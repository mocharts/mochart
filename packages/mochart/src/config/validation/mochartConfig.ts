import validators from './validators.js';
import { getMessage, getPropertyMessage, getMessages, addWarningMessages, DEFAULT } from './messages.js';
import type { InheritedErrors, LocatedValidationMessage } from './messages.js';
import { CHART_TYPE_PIE, NONE, CONFIG_VERSION, RENDERER_BAR, RENDERER_SPAN, SCALE_LOG } from '../core/constants.js';
import { configWithAll, filterConfig, filterConfigs, getConfigKey, getRawIndices } from '../core/configUtils.js';
import { getConfigWithDefaults, sectionKeyAllMap } from '../core/mochartConfig.js';
import { getDefaults } from '../defaults/mochartConfig.js';

import accessibilityValidators from './accessibilityConfig.js';
import animationValidators from './animationConfig.js';
import chartValidators from './chartConfig.js';
import colorPaletteValidators from './colorPaletteConfig.js';
import clipIndicatorValidators from './clipIndicatorConfig.js';
import crosshairValidators from './crosshairConfig.js';
import categoryAxisValidators from './categoryAxisConfig.js';
import { getAxisCrossRules, validateAxisBounds, validateThresholdEntries, validateStepRules, validateTickEntries } from './axisConfig.js';
import legendValidators from './legendConfig.js';
import linearGradientValidators from './linearGradientConfig.js';
import patternValidators from './patternConfig.js';
import pieValidators from './pieConfig.js';
import plotValidators from './plotConfig.js';
import radialGradientValidators from './radialGradientConfig.js';
import valueAxisValidators from './valueAxisConfig.js';
import seriesValidators from './seriesConfig.js';
import seriesGroupValidators from './seriesGroupConfig.js';
import seriesStackValidators from './seriesStackConfig.js';
import titleValidators from './titleConfig.js';
import tooltipValidators from './tooltipConfig.js';
import type { Validator } from '@mochart/movalid';
import type { ConfigDiagnostic, ConfigValidation, DetailedConfigValidation } from '../../types/config.js';

type ConfigRecord = Record<string, unknown>;
type ValidatorMap = Record<string, Validator>;
type SectionReference = { section: string | string[]; key: string; commonKey?: string };
interface ConfigSectionValidator {
  validator: Validator;
  validators?: (configSection: ConfigRecord, config?: ConfigRecord) => ValidatorMap;
  list?: boolean;
  uniqueKeys?: string[];
  allExcludedKeys?: string[];
  references?: Record<string, SectionReference>;
  commonReferences?: Record<string, SectionReference>;
  crossRules?: Record<string, () => string | string[]>; // rules checked by dedicated passes below, by member path, listed here so the reference docs show them
  allKey?: string;
}

interface InternalConfigValidation extends ConfigValidation {
  errorDetails: LocatedValidationMessage[];
  warningDetails: LocatedValidationMessage[];
}

function isConfigRecord(value: unknown): value is ConfigRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const objectValidator = validators.object();
const arrayOfObjectsOrEmpty = validators.arrayOf(objectValidator, true);

export const allValidator = validators.object();

export function getUniqueMessage() {
  return 'should be unique';
}

function formatSectionKey(sectionKey: string | string[]): string {
  if (Array.isArray(sectionKey)) {
    return sectionKey.join(' or ');
  }
  else {
    return sectionKey;
  }
}

export function getReferenceMessage(sourceSectionKey: string | string[], sourceProperty: string): string {
  return 'should equal the ' + sourceProperty + ' property of one of the ' + formatSectionKey(sourceSectionKey);
}

export function getCommonReferenceMessage(sourceSectionKey: string | string[], sourceProperty: string, commonProperty: string): string {
  return 'should equal the ' + sourceProperty + ' property of one of the ' + formatSectionKey(sourceSectionKey) + ' that has the same ' + commonProperty + ' property';
}

export function getFollowSeriesMessage(): string {
  return 'should equal the id property of a series that does not itself set followSeries';
}

export function getStackGroupMessage(): string {
  return 'should equal the id property of a series stack whose series all share this series\' group property';
}

export function getSpanGroupMessage(): string {
  return 'should equal the id property of a series group whose series are all "span" series or include no "span" series';
}

export function getLogCategoryBarMessage(): string {
  return 'should not be "bar" when categoryAxis.scale is "log", since equal value distances take unequal widths there';
}

export function getGradientIdMessage(): string {
  return 'should be unique across linearGradients and radialGradients';
}

/** Whether a series stack draws on the value axis: a stack with no axis is on the sole value axis, since an axis is required on the stack when there are more. */
function hasStackOnAxis(valueAxis: ConfigRecord, config?: ConfigRecord): boolean {
  const stacks = config?.seriesStacks;
  const valueAxes = config?.valueAxes;
  if (!Array.isArray(stacks) || valueAxis.id === undefined) {
    return false;
  }
  const firstAxisId = Array.isArray(valueAxes) && isConfigRecord(valueAxes[0]) ? valueAxes[0].id : undefined;
  return stacks.some(stack => isConfigRecord(stack) && (stack.axis ?? firstAxisId) === valueAxis.id);
}

export const configWithoutAllValidators: Record<string, ConfigSectionValidator> = {
  version: {
    // optional: an omitted version means the current config format; a present
    // version must be one the migration machinery knows
    validator: validators.equal(CONFIG_VERSION).orEqual(undefined)
  },
  id: {
    validator: validators.any()
  },
  accessibility: {
    validator: objectValidator,
    validators: () => accessibilityValidators()
  },
  animation: {
    validator: objectValidator,
    validators: () => animationValidators()
  },
  chart: {
    validator: objectValidator,
    validators: () => chartValidators()
  },
  colorPalette: {
    validator: objectValidator,
    validators: () => colorPaletteValidators()
  },
  clipIndicator: {
    validator: objectValidator,
    validators: () => clipIndicatorValidators()
  },
  crosshair: {
    validator: objectValidator,
    validators: () => crosshairValidators()
  },
  categoryAxis: {
    validator: objectValidator,
    validators: (configSection: ConfigRecord, config?: ConfigRecord) => {
      const chart = config?.chart;
      return categoryAxisValidators(configSection, isConfigRecord(chart) && chart.type === CHART_TYPE_PIE);
    },
    crossRules: getAxisCrossRules(true)
  },
  legend: {
    validator: objectValidator,
    validators: () => legendValidators()
  },
  linearGradients: {
    list: true,
    validator: arrayOfObjectsOrEmpty,
    validators: () => linearGradientValidators(),
    uniqueKeys: ['id'],
    allExcludedKeys: ['ignore'],
    crossRules: {
      id: getGradientIdMessage
    }
  },
  patterns: {
    list: true,
    validator: arrayOfObjectsOrEmpty,
    validators: (configSection: ConfigRecord) => patternValidators(configSection),
    uniqueKeys: ['id'],
    allExcludedKeys: ['ignore', 'type', 'rotation', 'lineWidth', 'radius']
  },
  pie: {
    validator: objectValidator,
    validators: () => pieValidators()
  },
  plot: {
    validator: objectValidator,
    validators: () => plotValidators()
  },
  radialGradients: {
    list: true,
    validator: arrayOfObjectsOrEmpty,
    validators: () => radialGradientValidators(),
    uniqueKeys: ['id'],
    allExcludedKeys: ['ignore'],
    crossRules: {
      id: getGradientIdMessage
    }
  },
  valueAxes: {
    list: true,
    validator: arrayOfObjectsOrEmpty,
    validators: (configSection: ConfigRecord, config?: ConfigRecord) => {
      const chart = config?.chart;
      return valueAxisValidators(configSection, isConfigRecord(chart) && chart.type === CHART_TYPE_PIE, hasStackOnAxis(configSection, config));
    },
    uniqueKeys: ['id', 'order'],
    allExcludedKeys: ['ignore'],
    crossRules: getAxisCrossRules(false)
  },
  series: {
    list: true,
    validator: arrayOfObjectsOrEmpty,
    validators: (configSection: ConfigRecord, config?: ConfigRecord) => {
      const chart = config?.chart;
      return seriesValidators(configSection, isConfigRecord(chart) && chart.type === CHART_TYPE_PIE);
    },
    uniqueKeys: ['id', 'order'],
    allExcludedKeys: ['ignore'],
    references: {
      axis: { section: 'valueAxes', key: 'id' },
      group: { section: 'seriesGroups', key: 'id' },
      stack: { section: 'seriesStacks', key: 'id' },
      gradient: { section: ['linearGradients', 'radialGradients'], key: 'id' },
      pattern: { section: 'patterns', key: 'id' },
      followSeries: { section: 'series', key: 'id' }
    },
    commonReferences: {
      stack: { section: 'seriesStacks', key: 'id', commonKey: 'axis' }
    },
    crossRules: {
      renderer: getLogCategoryBarMessage,
      stack: getStackGroupMessage,
      group: getSpanGroupMessage,
      followSeries: getFollowSeriesMessage
    }
  },
  seriesGroups: {
    list: true,
    validator: arrayOfObjectsOrEmpty,
    validators: () => seriesGroupValidators(),
    uniqueKeys: ['id'],
    allExcludedKeys: ['ignore']
  },
  seriesStacks: {
    list: true,
    validator: arrayOfObjectsOrEmpty,
    validators: () => seriesStackValidators(),
    uniqueKeys: ['id'],
    allExcludedKeys: ['ignore'],
    references: {
      axis: { section: 'valueAxes', key: 'id' }
    }
  },
  title: {
    validator: objectValidator,
    validators: () => titleValidators()
  },
  tooltip: {
    validator: objectValidator,
    validators: (configSection: ConfigRecord) => tooltipValidators(configSection)
  }
};

export const configSectionValidators = {
  ...configWithoutAllValidators
};

const allKeys = Object.keys(sectionKeyAllMap);
let validator: ConfigSectionValidator;
for (const allKey of allKeys) {
  validator = configSectionValidators[allKey];
  validator.allKey = sectionKeyAllMap[allKey];
  configSectionValidators[validator.allKey] = validator;
}

/** Validates a raw config, returning readable errors and warnings. `defaults` is derived when omitted; with `strict` (the default) warnings make the config invalid. */
export default function validateConfig(configWithoutDefaults: unknown, configDefaults: ConfigRecord = getDefaults(configWithoutDefaults), strict = true): ConfigValidation {
  const { valid, errors, warnings } = validateConfigInternal(configWithoutDefaults, configDefaults, strict);
  return { valid, errors, warnings };
}

function validateConfigInternal(configWithoutDefaults: unknown, configDefaults: ConfigRecord, strict = true): InternalConfigValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const errorDetails: LocatedValidationMessage[] = [];
  const warningDetails: LocatedValidationMessage[] = [];
  if (objectValidator(configWithoutDefaults) && isConfigRecord(configWithoutDefaults)) {
    const config = getConfigWithDefaults(configWithoutDefaults, configDefaults);
    addWarningMessages('config', config, configSectionValidators, warnings, warningDetails);
    const sectionKeys = Object.keys(configWithoutAllValidators);
    for (const sectionKey of sectionKeys) {
      const { validator, allKey } = configWithoutAllValidators[sectionKey]!;
      if (allKey && config[allKey] !== undefined) { // all is optional, only validate if set
        if (!isConfigRecord(configWithoutDefaults[allKey])) {
          const message = objectValidator.getErrorMessage(config[allKey]);
          errors.push(getMessage(allKey, message));
          errorDetails.push({ path: [allKey], message });
        }
      }
      const { list, validators, uniqueKeys, allExcludedKeys, references, commonReferences } = configWithoutAllValidators[sectionKey]!;
      const priorErrorCount = errors.length;
      if (list === true) {
        const sectionValue = configWithoutDefaults[sectionKey];
        if (sectionValue !== undefined) {
          // tolerated shapes: the single-object shorthand and the empty array (behaves like an unspecified
          // section); an array with invalid entries must report the arrayOf message
          if (!validator(sectionValue) && !isConfigRecord(sectionValue) && !(Array.isArray(sectionValue) && sectionValue.length === 0)) {
            const message = validator.getErrorMessage(sectionValue);
            errors.push(getMessage(sectionKey, message));
            errorDetails.push({ path: [sectionKey], message });
          }
        }
        if ((configDefaults[sectionKey] !== undefined || configWithoutDefaults[sectionKey] === undefined) && !validator(configDefaults[sectionKey])) {
          const prefix = configDefaults[sectionKey] === undefined ? '' : DEFAULT;
          const message = validator.getErrorMessage(configDefaults[sectionKey]);
          errors.push(getMessage(prefix + sectionKey, message));
          errorDetails.push({ path: [sectionKey], message });
        }
      }
      else {
        if (configWithoutDefaults[sectionKey] !== undefined) {
          if (!validator(configWithoutDefaults[sectionKey])) {
            const message = validator.getErrorMessage(configWithoutDefaults[sectionKey]);
            errors.push(getMessage(sectionKey, message));
            errorDetails.push({ path: [sectionKey], message });
          }
        }
        if ((configDefaults[sectionKey] !== undefined || configWithoutDefaults[sectionKey] === undefined) && !validator(configDefaults[sectionKey])) {
          const prefix = configDefaults[sectionKey] === undefined ? '' : DEFAULT;
          const message = validator.getErrorMessage(configDefaults[sectionKey]);
          errors.push(getMessage(prefix + sectionKey, message));
          errorDetails.push({ path: [sectionKey], message });
        }
      }
      if (priorErrorCount === errors.length && validators) {
        if (list === true) {
          validateConfigSections(config, configWithoutDefaults, configDefaults, sectionKey, allKey, validators, uniqueKeys, allExcludedKeys,
            errors, warnings, errorDetails, warningDetails);
        }
        else {
          validateConfigSection(config, configWithoutDefaults, configDefaults, sectionKey, allKey, validators, uniqueKeys, allExcludedKeys,
            errors, warnings, errorDetails, warningDetails);
        }
        if (Array.isArray(uniqueKeys)) {
          for (const uniqueKey of uniqueKeys) {
            validateUnique(config, configWithoutDefaults, configDefaults, sectionKey, allKey, uniqueKey, errors, errorDetails);
          }
        }
        if (references) {
          const referenceKeys = Object.keys(references);
          for (const referenceKey of referenceKeys) {
            if (references[referenceKey]) {
              const { section, key } = references[referenceKey]!;
              validateReferences(config, configWithoutDefaults, configDefaults, sectionKey, allKey, referenceKey, section, key,
                errors, errorDetails);
            }
          }
        }
        if (commonReferences) {
          const referenceKeys = Object.keys(commonReferences);
          for (const referenceKey of referenceKeys) {
            const reference = commonReferences[referenceKey];
            if (reference && typeof reference.section === 'string' && reference.commonKey) {
              const { section, key, commonKey } = reference;
              validateCommonReferences(config, configWithoutDefaults, configDefaults, sectionKey, allKey, referenceKey, section,
                key, commonKey, errors, errorDetails);
            }
          }
        }
      }
    }
    validateFollowSeries(config, configWithoutDefaults, errors, errorDetails);
    validateStackGroups(config, configWithoutDefaults, errors, errorDetails);
    validateSpanGroups(config, configWithoutDefaults, errors, errorDetails);
    validateLogCategoryBars(config, configWithoutDefaults, errors, errorDetails);
    validateGradientIds(config, configWithoutDefaults, errors, errorDetails);
    validateAxisBounds(config, configWithoutDefaults, errors, errorDetails);
    validateThresholdEntries(config, configWithoutDefaults, errors, errorDetails);
    validateStepRules(config, configWithoutDefaults, errors, errorDetails);
    validateTickEntries(config, configWithoutDefaults, errors, errorDetails);
  }
  else {
    const message = objectValidator.getErrorMessage(configWithoutDefaults);
    errors.push(getMessage('config', message));
    errorDetails.push({ path: [], message });
  }
  const valid = errors.length === 0 && (strict === false || warnings.length === 0);

  return {
    valid,
    errors,
    warnings,
    errorDetails,
    warningDetails
  };
}

function diagnosticFromDetail(detail: LocatedValidationMessage, severity: 'error' | 'warning'): ConfigDiagnostic {
  return { ...detail, severity, source: 'mochart' };
}

/**
 * Validate a config and additionally return path-addressable diagnostics for
 * editor integrations. The legacy validateConfig result deliberately keeps
 * its exact three-property shape.
 */
export function validateConfigDetailed(configWithoutDefaults: unknown, configDefaults: ConfigRecord = getDefaults(configWithoutDefaults), strict = true): DetailedConfigValidation {
  const { errorDetails, warningDetails, ...validation } = validateConfigInternal(configWithoutDefaults, configDefaults, strict);
  return {
    ...validation,
    diagnostics: [
      ...errorDetails.map(detail => diagnosticFromDetail(detail, 'error')),
      ...warningDetails.map(detail => diagnosticFromDetail(detail, 'warning'))
    ]
  };
}

function validateConfigSection(config: ConfigRecord, configWithoutDefaults: ConfigRecord, configDefaults: ConfigRecord, sectionKey: string, allKey: string | undefined, sectionValidators: (section: ConfigRecord, config?: ConfigRecord) => ValidatorMap, uniqueKeys: string[] | undefined, allExcludedKeys: string[] | undefined, errors: string[], warnings: string[], errorDetails: LocatedValidationMessage[], warningDetails: LocatedValidationMessage[]): void {
  validateSection(sectionKey, allKey, config[sectionKey], configWithoutDefaults[sectionKey], configDefaults[sectionKey],
    allKey ? config[allKey] : null, sectionValidators, config, uniqueKeys, allExcludedKeys, errors, warnings, errorDetails, warningDetails, false);
}

function safeIndex(array: unknown, i: number): unknown {
  return Array.isArray(array) ? array[i] : undefined;
}

function getRawSections(configWithoutDefaults: ConfigRecord, sectionKey: string): unknown[] {
  const rawSections = configWithoutDefaults[sectionKey];
  return Array.isArray(rawSections) ? rawSections : [rawSections];
}

function validateConfigSections(config: ConfigRecord, configWithoutDefaults: ConfigRecord, configDefaults: ConfigRecord, sectionKey: string, allKey: string | undefined, sectionValidators: (section: ConfigRecord, config?: ConfigRecord) => ValidatorMap, uniqueKeys: string[] | undefined, allExcludedKeys: string[] | undefined, errors: string[], warnings: string[], errorDetails: LocatedValidationMessage[], warningDetails: LocatedValidationMessage[]): void {
  const sections = config[sectionKey] as unknown[];
  const rawSections = getRawSections(configWithoutDefaults, sectionKey);
  const rawIndices = getRawIndices(rawSections);
  const sectionDefaults = configDefaults[sectionKey];
  const all = allKey ? config[allKey] : null;
  let rawIndex: number | undefined;
  const inheritingCounts: Record<string, number> = Object.create(null); // null proto: keys come from user configs
  const inheritedFailures = new Map<string, { detail: LocatedValidationMessage; entries: number[] }>();
  for (let i = 0; i < sections.length; i++) {
    rawIndex = rawIndices[i];
    const inherited = validateSection(sectionKey, allKey, safeIndex(sections, i), rawIndex === undefined ? undefined : rawSections[rawIndex], safeIndex(sectionDefaults, i),
      all, sectionValidators, config, uniqueKeys, allExcludedKeys, errors, warnings, errorDetails, warningDetails, false, rawIndex ?? i, i === 0);
    if (inherited !== null) {
      for (const key of inherited.keys) {
        inheritingCounts[key] = (inheritingCounts[key] ?? 0) + 1;
      }
      for (let j = 0; j < inherited.messages.length; j++) {
        const failure = inheritedFailures.get(inherited.messages[j]!) ?? { detail: inherited.details[j]!, entries: [] };
        failure.entries.push(rawIndex ?? i);
        inheritedFailures.set(inherited.messages[j]!, failure);
      }
    }
  }
  // an all-config value that only some of the entries inheriting it fail under names those entries
  for (const [message, { detail, entries }] of inheritedFailures) {
    if (entries.length < (inheritingCounts[String(detail.path[1])] ?? 0)) {
      const inheritedBy = ' (inherited by ' + entries.map(entry => sectionKey + '[' + entry + ']').join(', ') + ')';
      const reported = errorDetails.find(existing => existing.message === detail.message && sameMessagePath(existing.path, detail.path));
      errors[errors.indexOf(message)] = message + inheritedBy;
      if (reported !== undefined) {
        reported.message += inheritedBy;
      }
    }
  }
  if (sections.length === 0 && all) {
    // the bare all-config lacks the entry defaults the conditional rules read (stack, renderer…), so it is
    // validated as the entry it would build: the defaults of a lone empty entry, which the defaults merge with it
    const allDefaults = safeIndex(getDefaults({ ...configWithoutDefaults, [sectionKey]: [{}] })[sectionKey], 0);
    validateSection(sectionKey, allKey, configWithAll(allDefaults, all), undefined, undefined, all, sectionValidators, config, uniqueKeys, allExcludedKeys,
      errors, warnings, errorDetails, warningDetails, true);
  }
}

function pushAll(target: string[], source: string[]): void {
  if (source.length > 0) {
    for (const item of source) {
      target.push(item);
    }
  }
}

function validateSection(sectionKey: string, allKey: string | undefined, section: unknown, sectionWithoutDefaults: unknown, sectionDefaults: unknown, all: unknown, sectionValidators: (section: ConfigRecord, config?: ConfigRecord) => ValidatorMap, config: ConfigRecord, uniqueKeys: string[] | undefined, allExcludedKeys: string[] | undefined, errors: string[], warnings: string[], errorDetails: LocatedValidationMessage[], warningDetails: LocatedValidationMessage[], onlyAll: boolean, i: number | undefined = undefined, first: boolean = i === undefined || i === 0): InheritedErrors | null {
  const sectionAll = configWithAll(section, all);
  const messages = getMessages(sectionKey, allKey, uniqueKeys, sectionWithoutDefaults, sectionDefaults, all,
    sectionValidators(isConfigRecord(sectionAll) ? sectionAll : {}, config), onlyAll, i, first, allExcludedKeys);
  const { errorMessages, warningMessages } = messages;
  // an all-config value failing the same rule under several entries reports once
  pushAll(errors, errorMessages.filter(message => errors.indexOf(message) === -1));
  pushAll(warnings, warningMessages);
  errorDetails.push(...messages.errorDetails.filter(detail =>
    !errorDetails.some(existing => existing.message === detail.message && sameMessagePath(existing.path, detail.path))));
  warningDetails.push(...messages.warningDetails);
  return messages.inherited;
}

function sameMessagePath(a: LocatedValidationMessage['path'], b: LocatedValidationMessage['path']): boolean {
  return a.length === b.length && a.every((segment, index) => segment === b[index]);
}

function validateUnique(config: ConfigRecord, configWithoutDefaults: ConfigRecord, _configDefaults: ConfigRecord, sectionKey: string, _allKey: string | undefined, property: string, errors: string[], errorDetails: LocatedValidationMessage[]): void {
  // Uniqueness holds on the built entries (raw and defaulted values merged); checking them
  // separately misses cross collisions, e.g. an explicit id equal to another entry's defaulted id.
  const sections = config[sectionKey];
  if (!Array.isArray(sections)) {
    return;
  }
  const rawIndices = getRawIndices(getRawSections(configWithoutDefaults, sectionKey));
  const seen: Record<string, boolean> = Object.create(null); // null proto: ids like "constructor" must not hit Object.prototype
  for (const section of sections) {
    const key = isConfigRecord(section) ? getConfigKey(section[property]) : null;
    if (key !== null && section[property] !== undefined) {
      seen[key] = seen[key] !== undefined;
    }
  }
  for (let i = 0; i < sections.length; i++) {
    const section = sections[i];
    const key = isConfigRecord(section) ? getConfigKey(section[property]) : null;
    if (key !== null && section[property] !== undefined && seen[key] === true) {
      const message = getUniqueMessage() + ': ' + JSON.stringify(section[property]);
      const reportIndex = rawIndices[i] ?? i;
      errors.push(getPropertyMessage(sectionKey, property, message, reportIndex));
      errorDetails.push({ path: [sectionKey, reportIndex, property], message });
    }
  }
}

function validateReferencesInternal(config: ConfigRecord, targetSections: unknown, targetSectionKey: string, targetProperty: string, sourceSectionKey: string | string[], sourceProperty: string, errors: string[], errorDetails: LocatedValidationMessage[], rawIndices: number[] | null = null): void {
  let sourceSections: unknown = undefined;
  if (Array.isArray(sourceSectionKey)) {
    let combinedSourceSections: unknown[] = [];
    for (const sectionKey of sourceSectionKey) {
      if (Array.isArray(config[sectionKey])) {
        combinedSourceSections = combinedSourceSections.concat(config[sectionKey]);
      }
    }
    sourceSections = combinedSourceSections;
  }
  else {
    sourceSections = config[sourceSectionKey];
  }
  if (Array.isArray(sourceSections)) {
    const sources: Record<string, boolean> = Object.create(null); // null proto: ids like "__proto__" must be storable
    const sourceSectionRecords = sourceSections.filter(isConfigRecord);
    for (const sourceSection of sourceSectionRecords) {
      const key = getConfigKey(sourceSection[sourceProperty]);
      if (key !== null && sourceSection[sourceProperty] !== undefined) {
        sources[key] = true;
      }
    }
    if (Array.isArray(targetSections)) {
      for (let i = 0; i < targetSections.length; i++) {
        const target: unknown = targetSections[i];
        if (!isConfigRecord(target)) {
          continue;
        }
        const key = getConfigKey(target[targetProperty]);
        if (key !== null && target[targetProperty] !== undefined && target[targetProperty] !== NONE && sources[key] !== true) {
          const message = getReferenceMessage(sourceSectionKey, sourceProperty) + ': ' + JSON.stringify(target[targetProperty]);
          const reportIndex = rawIndices !== null ? rawIndices[i]! : i;
          errors.push(getPropertyMessage(targetSectionKey, targetProperty, message, reportIndex));
          const cleanSectionKey = targetSectionKey.startsWith(DEFAULT)
            ? targetSectionKey.slice(DEFAULT.length) : targetSectionKey;
          errorDetails.push({ path: [cleanSectionKey, reportIndex, targetProperty], message });
        }
      }
    }
    else if (isConfigRecord(targetSections)) {
      const target = targetSections;
      const key = getConfigKey(target[targetProperty]);
      if (key !== null && target[targetProperty] !== undefined && target[targetProperty] !== NONE && sources[key] !== true) {
        const message = getReferenceMessage(sourceSectionKey, sourceProperty) + ': ' + JSON.stringify(target[targetProperty]);
        errors.push(getPropertyMessage(targetSectionKey, targetProperty, message));
        const cleanSectionKey = targetSectionKey.startsWith(DEFAULT)
          ? targetSectionKey.slice(DEFAULT.length) : targetSectionKey;
        errorDetails.push({ path: [cleanSectionKey, targetProperty], message });
      }
    }
  }
}

function validateReferences(config: ConfigRecord, configWithoutDefaults: ConfigRecord, configDefaults: ConfigRecord, targetSectionKey: string, targetAllKey: string | undefined, targetProperty: string, sourceSectionKey: string | string[], sourceProperty: string, errors: string[], errorDetails: LocatedValidationMessage[]): void {
  if (targetAllKey) {
    validateReferencesInternal(config, configDefaults[targetAllKey], DEFAULT + targetAllKey, targetProperty, sourceSectionKey,
      sourceProperty, errors, errorDetails);
  }
  validateReferencesInternal(config, configDefaults[targetSectionKey], DEFAULT + targetSectionKey, targetProperty,
    sourceSectionKey, sourceProperty, errors, errorDetails);

  if (targetAllKey) {
    validateReferencesInternal(config, configWithoutDefaults[targetAllKey], targetAllKey, targetProperty, sourceSectionKey,
      sourceProperty, errors, errorDetails);
  }
  // entries carrying ignore: true are "as though not specified", so they must not be
  // cross-checked; report at the raw index so messages still point at the user's own array
  const rawTargetSection = configWithoutDefaults[targetSectionKey];
  const targetSection = Array.isArray(rawTargetSection) ? filterConfigs(rawTargetSection) : filterConfig(rawTargetSection) ? rawTargetSection : undefined;
  validateReferencesInternal(config, targetSection,
    targetSectionKey, targetProperty, sourceSectionKey, sourceProperty, errors, errorDetails, getRawIndices(rawTargetSection));
}

// follower lookups never walk transitively, so a follower must not itself be followed
function validateFollowSeries(config: ConfigRecord, configWithoutDefaults: ConfigRecord, errors: string[], errorDetails: LocatedValidationMessage[]): void {
  const seriesSections = config['series'];
  if (!Array.isArray(seriesSections)) {
    return;
  }
  const isFollower: Record<string, boolean> = Object.create(null); // null proto: ids like "__proto__" must be storable
  for (const section of seriesSections.filter(isConfigRecord)) {
    const key = getConfigKey(section['id']);
    if (key !== null && section['id'] !== undefined && section['followSeries'] !== undefined && section['followSeries'] !== NONE) {
      isFollower[key] = true;
    }
  }
  const rawIndices = getRawIndices(configWithoutDefaults['series']);
  for (let i = 0; i < seriesSections.length; i++) {
    const section = seriesSections[i];
    if (!isConfigRecord(section)) {
      continue;
    }
    const followSeries = section['followSeries'];
    const key = getConfigKey(followSeries);
    if (key === null || followSeries === undefined || followSeries === NONE || isFollower[key] !== true) {
      continue;
    }
    const message = getFollowSeriesMessage() + ': ' + JSON.stringify(followSeries);
    const reportIndex = rawIndices?.[i] ?? i;
    errors.push(getPropertyMessage('series', 'followSeries', message, reportIndex));
    errorDetails.push({ path: ['series', reportIndex, 'followSeries'], message });
  }
}

// series.gradient resolves against both gradient lists at once, so an id shared between them would paint two different gradients
function validateGradientIds(config: ConfigRecord, configWithoutDefaults: ConfigRecord, errors: string[], errorDetails: LocatedValidationMessage[]): void {
  const sectionKeys = ['linearGradients', 'radialGradients'];
  const idSections: Record<string, string[]> = Object.create(null); // null proto: ids like "__proto__" must be storable
  for (const sectionKey of sectionKeys) {
    const sections = config[sectionKey];
    if (Array.isArray(sections)) {
      for (const section of sections.filter(isConfigRecord)) {
        const key = getConfigKey(section['id']);
        if (key !== null && section['id'] !== undefined) {
          (idSections[key] ??= []).push(sectionKey);
        }
      }
    }
  }
  for (const sectionKey of sectionKeys) {
    const sections = config[sectionKey];
    if (!Array.isArray(sections)) {
      continue;
    }
    const rawIndices = getRawIndices(configWithoutDefaults[sectionKey]);
    for (let i = 0; i < sections.length; i++) {
      const section = sections[i];
      const key = isConfigRecord(section) ? getConfigKey(section['id']) : null;
      if (key === null || section['id'] === undefined || !idSections[key]!.some(otherKey => otherKey !== sectionKey)) {
        continue;
      }
      const message = getGradientIdMessage() + ': ' + JSON.stringify(section['id']);
      const reportIndex = rawIndices?.[i] ?? i;
      errors.push(getPropertyMessage(sectionKey, 'id', message, reportIndex));
      errorDetails.push({ path: [sectionKey, reportIndex, 'id'], message });
    }
  }
}

// a stack's members share one column, but sub-slots are assigned per group, so a stack spanning groups would staircase
function validateStackGroups(config: ConfigRecord, configWithoutDefaults: ConfigRecord, errors: string[], errorDetails: LocatedValidationMessage[]): void {
  const seriesSections = config['series'];
  if (!Array.isArray(seriesSections)) {
    return;
  }
  const stackGroups: Record<string, unknown> = Object.create(null); // null proto: ids like "__proto__" must be storable
  const rawIndices = getRawIndices(configWithoutDefaults['series']);
  for (let i = 0; i < seriesSections.length; i++) {
    const section = seriesSections[i];
    if (!isConfigRecord(section)) {
      continue;
    }
    const stack = section['stack'];
    const group = section['group'];
    const stackKey = getConfigKey(stack);
    if (stackKey === null || stack === undefined || stack === NONE || group === undefined) {
      continue;
    }
    if (!(stackKey in stackGroups)) {
      stackGroups[stackKey] = group;
      continue;
    }
    if (stackGroups[stackKey] === group) {
      continue;
    }
    const message = getStackGroupMessage() + ': ' + JSON.stringify(stackGroups[stackKey]) + ' vs ' + JSON.stringify(group);
    const reportIndex = rawIndices?.[i] ?? i;
    errors.push(getPropertyMessage('series', 'stack', message, reportIndex));
    errorDetails.push({ path: ['series', reportIndex, 'stack'], message });
  }
}

// span series split the plot height between them, and other series a category slot, so a group holds one kind
function validateSpanGroups(config: ConfigRecord, configWithoutDefaults: ConfigRecord, errors: string[], errorDetails: LocatedValidationMessage[]): void {
  const seriesSections = config['series'];
  if (!Array.isArray(seriesSections)) {
    return;
  }
  const groupSpans: Record<string, boolean> = Object.create(null); // null proto: ids like "__proto__" must be storable
  const rawIndices = getRawIndices(configWithoutDefaults['series']);
  for (let i = 0; i < seriesSections.length; i++) {
    const section = seriesSections[i];
    if (!isConfigRecord(section)) {
      continue;
    }
    const group = section['group'];
    const groupKey = getConfigKey(group);
    if (groupKey === null || group === undefined || group === NONE) {
      continue;
    }
    const span = section['renderer'] === RENDERER_SPAN;
    if (!(groupKey in groupSpans)) {
      groupSpans[groupKey] = span;
      continue;
    }
    if (groupSpans[groupKey] === span) {
      continue;
    }
    const message = getSpanGroupMessage() + ': ' + JSON.stringify(group);
    const reportIndex = rawIndices?.[i] ?? i;
    errors.push(getPropertyMessage('series', 'group', message, reportIndex));
    errorDetails.push({ path: ['series', reportIndex, 'group'], message });
  }
}

function validateLogCategoryBars(config: ConfigRecord, configWithoutDefaults: ConfigRecord, errors: string[], errorDetails: LocatedValidationMessage[]): void {
  const seriesSections = config['series'];
  const categoryAxis = config['categoryAxis'];
  if (!Array.isArray(seriesSections) || !isConfigRecord(categoryAxis) || categoryAxis['scale'] !== SCALE_LOG) {
    return;
  }
  const rawSeries = configWithoutDefaults['series'];
  const rawIndices = getRawIndices(rawSeries);
  const seriesDefaults = configWithoutDefaults['seriesDefaults'];
  // a bar inherited from seriesDefaults is reported once, where it was written
  const defaultsBar = isConfigRecord(seriesDefaults) && seriesDefaults['renderer'] === RENDERER_BAR;
  const message = getLogCategoryBarMessage();
  let inherited = false;
  for (let i = 0; i < seriesSections.length; i++) {
    const section = seriesSections[i];
    if (isConfigRecord(section) && section['renderer'] === RENDERER_BAR) {
      const reportIndex = rawIndices?.[i] ?? i;
      const rawSection: unknown = Array.isArray(rawSeries) ? rawSeries[reportIndex] : undefined;
      if (defaultsBar && isConfigRecord(rawSection) && rawSection['renderer'] === undefined) {
        inherited = true;
        continue;
      }
      errors.push(getPropertyMessage('series', 'renderer', message, reportIndex));
      errorDetails.push({ path: ['series', reportIndex, 'renderer'], message });
    }
  }
  if (inherited) {
    errors.push(getPropertyMessage('seriesDefaults', 'renderer', message));
    errorDetails.push({ path: ['seriesDefaults', 'renderer'], message });
  }
}

function validateCommonReferences(config: ConfigRecord, configWithoutDefaults: ConfigRecord, _configDefaults: ConfigRecord, targetSectionKey: string, _targetAllKey: string | undefined, targetProperty: string, sourceSectionKey: string, sourceProperty: string, commonProperty: string, errors: string[], errorDetails: LocatedValidationMessage[]): void {
  // The common invariant holds on the built entries (raw, defaulted and all-section values merged);
  // checking them separately misses cross pairings, e.g. an explicit axis with a defaulted stack.
  const sourceSections = config[sourceSectionKey];
  const targetSections = config[targetSectionKey];
  if (!Array.isArray(sourceSections) || !Array.isArray(targetSections)) {
    return;
  }
  const sourceProperties: Record<string, unknown> = Object.create(null); // null proto: ids like "constructor" must not hit Object.prototype
  for (const sourceSection of sourceSections.filter(isConfigRecord)) {
    const key = getConfigKey(sourceSection[sourceProperty]);
    if (key !== null && sourceSection[sourceProperty] !== undefined && sourceSection[commonProperty] !== undefined) {
      sourceProperties[key] = sourceSection[commonProperty];
    }
  }
  const rawIndices = getRawIndices(getRawSections(configWithoutDefaults, targetSectionKey));
  for (let i = 0; i < targetSections.length; i++) {
    const target = targetSections[i];
    const key = isConfigRecord(target) ? getConfigKey(target[targetProperty]) : null;
    if (key !== null && target[targetProperty] !== undefined && target[commonProperty] !== undefined &&
      sourceProperties[key] !== undefined && sourceProperties[key] !== target[commonProperty]) {
      const message = getCommonReferenceMessage(sourceSectionKey, sourceProperty, commonProperty) + ': ' +
        JSON.stringify(sourceProperties[key]) + ' vs ' + JSON.stringify(target[commonProperty]);
      const reportIndex = rawIndices[i] ?? i;
      errors.push(getPropertyMessage(targetSectionKey, targetProperty, message, reportIndex));
      errorDetails.push({ path: [targetSectionKey, reportIndex, targetProperty], message });
    }
  }
}
