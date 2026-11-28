import { Renderer, svgEl, textEl } from '../render/index.js';

import { getSeriesLabelFormat } from '../utils/ValueFormat.js';
import { getScaledValue, getValueOffsetByDomainFraction } from '../data/DomainFraction.js';
import { mochartCssClasses } from '../utils/ChartDom.js';
import { NONE, AUTO, LABEL_POSITION_CENTER, LABEL_POSITION_INSIDE, MISSING_VALUE_MODE_BASE, RENDERER_BAR, SCALE_LOG } from '../config/core/constants.js';
import { translate, isMissingValue, trimText } from '../utils/utils.js';
import { getSeriesLabelFillColor, getSeriesLabelStrokeColor } from '../utils/SeriesColors.js';
import { getSeriesFocusPercentage } from '../utils/SeriesFocus.js';
import { getFocusStyle, getCategoryFocusPercentage } from '../utils/FocusValue.js';
import { resolveFontStyle } from '../utils/font.js';
import type { El, ElListAdapter, TextEl } from '../render/index.js';
import type { ColorPaletteConfig, FontConfig } from '../types/config.js';
import type { EnhancedSeriesConfig } from '../types/enhanced.js';
import type { FocusData } from '../types/animation.js';
import type { NullableDomain, SeriesPositionData, SeriesValueObject } from '../types/data.js';
import type { LabelPosition } from '../config/core/constants.js';
import { CategoryShapeCache } from '../utils/CategoryShapes.js';
import type { CategoryShape } from '../utils/CategoryShapes.js';

const getLabelPosition = (isAboveBase: boolean, hasBase: boolean, seriesConfig: EnhancedSeriesConfig): LabelPosition => {
  let { position: labelPosition } = seriesConfig.label;
  if (hasBase) {
    const labelAboveBasePosition = seriesConfig.label.aboveBase.position, labelBelowBasePosition = seriesConfig.label.belowBase.position;
    if (isAboveBase && labelAboveBasePosition !== AUTO) {
      labelPosition = labelAboveBasePosition;
    }
    else if (!isAboveBase && labelBelowBasePosition !== AUTO) {
      labelPosition = labelBelowBasePosition;
    }
  }
  return labelPosition;
};

const getTextAnchor = (inverted: boolean, isAboveBase: boolean, position: LabelPosition): 'middle' | 'start' | 'end' => {
  return (!inverted || position === LABEL_POSITION_CENTER) ? 'middle' :
    (position === LABEL_POSITION_INSIDE ? (isAboveBase ? 'end' : 'start') : (isAboveBase ? 'start' : 'end'));
};

const getDY = (inverted: boolean, isAboveBase: boolean, position: LabelPosition): string => {
  return (inverted || position === LABEL_POSITION_CENTER) ? '0.35em' :
    (position === LABEL_POSITION_INSIDE ? (isAboveBase ? '1.35em' : '-0.65em') : (isAboveBase ? '-0.65em' : '1.35em'));
};

interface SeriesLabelShape extends CategoryShape { text: string }
interface SeriesLabelHandle { root: El; value: TextEl }

const labelAdapter: ElListAdapter<SeriesLabelShape, SeriesLabelHandle> = {
  key: (label: SeriesLabelShape) => label.key,
  create: () => {
    const root = svgEl('text');
    const value = textEl();
    root.append(value);
    return { root, value };
  },
  update: (handle: SeriesLabelHandle, label: SeriesLabelShape) => {
    handle.root.set(label.attrs);
    handle.value.set(label.text);
  }
};

interface SeriesLabelsProps {
  colorPaletteConfig: ColorPaletteConfig;
  seriesConfig: EnhancedSeriesConfig;
  seriesIndex: number;
  rawValueAxisDomain: NullableDomain;
  seriesPositionData: SeriesPositionData;
  filteredValues: SeriesValueObject;
  inverted: boolean;
  focusData: FocusData;
  accessibility: boolean;
  chartFont: FontConfig;
  onCategoryEnter: (categoryIndex: number) => void;
  onCategoryLeave: (categoryIndex: number) => void;
  onCategoryClick: (categoryIndex: number, event: Event) => void;
}

export default class SeriesLabels extends Renderer<SeriesLabelsProps> {
  root = svgEl('g');
  labels = this.elList<SeriesLabelShape, SeriesLabelHandle>(this.root);
  labelShapes = new CategoryShapeCache<SeriesLabelShape>('seriesLabel', () => this.props, shape => ({ ...shape, text: '' }));

  create() {
    return this.root.node;
  }

  sync() {
    const { colorPaletteConfig, seriesConfig, seriesIndex, rawValueAxisDomain, seriesPositionData,
      filteredValues, inverted, focusData, accessibility } = this.props;
    if (seriesConfig.labelProperty !== NONE) {
      const valueAxisConfig = seriesConfig.valueAxisConfig!; // a span series, with no axis, draws no labels
      const hasBase = valueAxisConfig.base !== NONE;
      const domainMin = rawValueAxisDomain[0];
      const domainMax = rawValueAxisDomain[1];

      if (domainMin !== null && domainMax !== null) {
        const { scale } = valueAxisConfig;
        const domain: [number, number] = [domainMin, domainMax];
        const base = hasBase ? Math.min(Math.max(valueAxisConfig.base!, domainMin), domainMax) : domainMin;
        const labels: SeriesLabelShape[] = [];
        const { max: maxValuesNullable, min: minValues, label: labelValuesNullable } = filteredValues;
        const maxValues = maxValuesNullable!;
        const labelValues = labelValuesNullable!;
        let labelStrokeColor, labelFillColor;

        let withinPercentages = (_seriesValue: number, _minSeriesValue?: number | null) => {
          return true;
        };

        const { offset: labelOffset } = seriesConfig.label;

        // a positive offset moves toward higher values: up when upright, right when inverted, the other way when reversed
        const { reversed } = valueAxisConfig;
        const offsetSign = inverted !== reversed ? 1 : -1;

        let getOffset = (_aboveBase: boolean) => {
          return offsetSign * labelOffset;
        };

        if (hasBase) {
          const aboveBaseLabelOffset = seriesConfig.label.aboveBase.offset === AUTO ? labelOffset : seriesConfig.label.aboveBase.offset;
          const belowBaseLabelOffset = seriesConfig.label.belowBase.offset === AUTO ? -1 * labelOffset : seriesConfig.label.belowBase.offset;

          getOffset = (aboveBase: boolean) => {
            return offsetSign * (aboveBase ? aboveBaseLabelOffset : belowBaseLabelOffset);
          };
        }

        const { minPositionFraction: labelMinPositionFraction, maxPositionFraction: labelMaxPositionFraction, aboveBase: aboveBaseLabel, belowBase: belowBaseLabel } = seriesConfig.label;
        const { minPositionFraction: labelAboveBaseMinPositionFraction, maxPositionFraction: labelAboveBaseMaxPositionFraction } = aboveBaseLabel;
        const { minPositionFraction: labelBelowBaseMinPositionFraction, maxPositionFraction: labelBelowBaseMaxPositionFraction } = belowBaseLabel;

        if ((labelMinPositionFraction !== NONE || labelMaxPositionFraction !== NONE) || (hasBase &&
            (labelAboveBaseMinPositionFraction !== NONE || labelAboveBaseMaxPositionFraction !== NONE ||
             labelBelowBaseMinPositionFraction !== NONE || labelBelowBaseMaxPositionFraction !== NONE)
          )) {

          let minValue: number | null = null;
          let maxValue: number | null = null;
          let aboveBaseMinValue: number | null = null;
          let aboveBaseMaxValue: number | null = null;
          let belowBaseMinValue: number | null = null;
          let belowBaseMaxValue: number | null = null;

          if (hasBase) {
            if (labelAboveBaseMinPositionFraction !== NONE && !(labelAboveBaseMinPositionFraction === AUTO && labelMinPositionFraction === NONE)) {
              const percent = (labelAboveBaseMinPositionFraction === AUTO ? labelMinPositionFraction : labelAboveBaseMinPositionFraction)!;
              aboveBaseMinValue = getValueOffsetByDomainFraction(scale, domain, base, percent);
            }
            if (labelAboveBaseMaxPositionFraction !== NONE && !(labelAboveBaseMaxPositionFraction === AUTO && labelMaxPositionFraction === NONE)) {
              const percent = (labelAboveBaseMaxPositionFraction === AUTO ? labelMaxPositionFraction : labelAboveBaseMaxPositionFraction)!;
              aboveBaseMaxValue = getValueOffsetByDomainFraction(scale, domain, domainMax, -percent);
            }
            if (labelBelowBaseMinPositionFraction !== NONE && !(labelBelowBaseMinPositionFraction === AUTO && labelMinPositionFraction === NONE)) {
              const percent = (labelBelowBaseMinPositionFraction === AUTO ? labelMinPositionFraction : labelBelowBaseMinPositionFraction)!;
              belowBaseMinValue = getValueOffsetByDomainFraction(scale, domain, base, -percent);
            }
            if (labelBelowBaseMaxPositionFraction !== NONE && !(labelBelowBaseMaxPositionFraction === AUTO && labelMaxPositionFraction === NONE)) {
              const percent = (labelBelowBaseMaxPositionFraction === AUTO ? labelMaxPositionFraction : labelBelowBaseMaxPositionFraction)!;
              belowBaseMaxValue = getValueOffsetByDomainFraction(scale, domain, domainMin, percent);
            }
            withinPercentages = (seriesValue: number) => {
              if (seriesValue >= base) {
                return (aboveBaseMinValue === null || seriesValue >= aboveBaseMinValue) && (aboveBaseMaxValue === null || seriesValue <= aboveBaseMaxValue);
              }
              else {
                return (belowBaseMinValue === null || seriesValue <= belowBaseMinValue) && (belowBaseMaxValue === null || seriesValue >= belowBaseMaxValue);
              }
            };
          }
          else {
            if (labelMinPositionFraction !== NONE) {
              minValue = getValueOffsetByDomainFraction(scale, domain, domainMin, labelMinPositionFraction);
            }
            if (labelMaxPositionFraction !== NONE) {
              maxValue = getValueOffsetByDomainFraction(scale, domain, domainMax, -labelMaxPositionFraction);
            }

            withinPercentages = (seriesValue: number) => {
              return (minValue === null || seriesValue >= minValue) && (maxValue === null || seriesValue <= maxValue);
            };
          }
        }
        if (seriesConfig.label.minRangeFraction !== NONE) {
          const oldWithinPercentages = withinPercentages;
          const hasStack = seriesConfig.stack !== NONE;
          // compared in scaled values, so the span is a share of the axis length on any scale
          const minScaledSpan = seriesConfig.label.minRangeFraction * (getScaledValue(scale, domainMax) - getScaledValue(scale, domainMin));
          // a value at or below 0 on a log axis is drawn past the minimum end, 0 or negative alike, so both scale to -Infinity
          const scaled = (value: number) => scale === SCALE_LOG && value <= 0 ? -Infinity : getScaledValue(scale, value);
          const spansEnough = (maxSeriesValue: number, valueMin: number) => Math.abs(scaled(maxSeriesValue) - scaled(valueMin)) >= minScaledSpan;

          if (hasStack) {
            if (hasBase) {
              withinPercentages = (maxSeriesValue: number, minSeriesValue?: number | null) => {
                let valueMin = base;
                if (minSeriesValue !== null && minSeriesValue !== undefined) {
                  valueMin = minSeriesValue;
                }
                return oldWithinPercentages(maxSeriesValue) && spansEnough(maxSeriesValue, valueMin);
              };
            }
            else {
              withinPercentages = (maxSeriesValue: number, minSeriesValue?: number | null) => {
                let valueMin = domainMin;
                if (minSeriesValue !== null && minSeriesValue !== undefined) {
                  valueMin = minSeriesValue;
                }
                return oldWithinPercentages(maxSeriesValue) && spansEnough(maxSeriesValue, valueMin);
              };
            }
          }
          else {
            // an unstacked value with no rangeProperty spans from where the bars start, like a stacked one
            const unstackedMin = hasBase ? base : domainMin;
            // a missing range end is drawn at the base only under missingValueMode base, and not when partialRangeIsMissing collapses the shape
            const missingRangeEndAtBase = seriesConfig.missingValueMode === MISSING_VALUE_MODE_BASE && !seriesConfig.partialRangeIsMissing;
            withinPercentages = (maxSeriesValue: number, minSeriesValue?: number | null) => {
              let valueMin = maxSeriesValue;
              if (minSeriesValue !== undefined) {
                valueMin = minSeriesValue ?? unstackedMin;
              }
              else if (missingRangeEndAtBase) {
                valueMin = unstackedMin;
              }
              return oldWithinPercentages(maxSeriesValue) && spansEnough(maxSeriesValue, valueMin);
            };
          }
        }

        const valueFormat = getSeriesLabelFormat(seriesConfig, valueAxisConfig);

        const { categoryFocusPercentages, valueAxisFocusPercentages, seriesFocusPercentages } = focusData;
        const seriesFocusPercentage = getSeriesFocusPercentage(seriesConfig, valueAxisFocusPercentages, seriesFocusPercentages);

        let focusPercentage, aboveBase, textAnchor, dy, seriesPosition, x, y;
        // Each side resolves its own position (labelAboveBasePosition/
        // labelBelowBasePosition fall back to labelPosition).
        const aboveBasePosition = getLabelPosition(true, hasBase, seriesConfig);
        const belowBasePosition = getLabelPosition(false, hasBase, seriesConfig);
        // the side is a value-space choice; the anchor/dy direction is a pixel-space one
        const aboveBaseTextAnchor = getTextAnchor(inverted, !reversed, aboveBasePosition);
        const belowBaseTextAnchor = getTextAnchor(inverted, reversed, belowBasePosition);
        const aboveBaseDY = getDY(inverted, !reversed, aboveBasePosition);
        const belowBaseDY = getDY(inverted, reversed, belowBasePosition);

        const { length, getDefined, getSeriesPosition, getCategoryPosition, getOffsetCategoryPosition, categoryValueExtent, skipped, skipCategoryIndexMap } = seriesPositionData;
        // a bar label centers on the bar's own slot (group sub-slot, barWidthFraction), not the category slot
        const isBar = seriesConfig.renderer === RENDERER_BAR;
        const labelFontStyle = resolveFontStyle(seriesConfig.label.font, this.props.chartFont);

        for (let i = 0; i < length; i++) {
          const skipI = skipped ? skipCategoryIndexMap[i] : i;
          // a missing prior (NaN) reads as undefined here, so the missing-value fallbacks above apply
          const minValue = minValues ? (isMissingValue(minValues[skipI]) ? undefined : minValues[skipI]) : null;
          if (getDefined(null, i) && !isMissingValue(labelValues[skipI]) && withinPercentages(maxValues[skipI]!, minValue)) {
            aboveBase = !hasBase || maxValues[skipI]! >= base;
            textAnchor = aboveBase ? aboveBaseTextAnchor : belowBaseTextAnchor;
            dy = aboveBase ? aboveBaseDY : belowBaseDY;

            focusPercentage = getCategoryFocusPercentage(categoryFocusPercentages[skipI], seriesFocusPercentage);
            labelFillColor = getSeriesLabelFillColor(colorPaletteConfig, seriesConfig, seriesIndex, focusPercentage, null, skipI);
            labelStrokeColor = getSeriesLabelStrokeColor(colorPaletteConfig, seriesConfig, seriesIndex, focusPercentage, null, skipI);
            const { strokeWidth: labelStrokeWidth, strokeDashArray: labelStrokeDashArray, strokeOpacity: labelStrokeOpacity, fillOpacity: labelFillOpacity } = getFocusStyle(focusPercentage, seriesConfig.label.textStyle);
            seriesPosition = getSeriesPosition(null, i)! + getOffset(aboveBase);
            const categoryPosition = isBar ? getOffsetCategoryPosition(null, i)! + categoryValueExtent / 2 : getCategoryPosition(null, i)!;
            x = inverted ? seriesPosition : categoryPosition;
            y = inverted ? categoryPosition : seriesPosition;
            const label = this.labelShapes.get(skipI);
            label.attrs = { className: label.className, transform: translate(x, y),
              textAnchor, dy, stroke: labelStrokeColor, fill: labelFillColor, fillOpacity: labelFillOpacity, strokeOpacity: labelStrokeOpacity,
              strokeWidth: labelStrokeWidth, strokeDasharray: labelStrokeDashArray, onPointerEnter: label.onPointerEnter, onPointerLeave: label.onPointerLeave, onClick: label.onClick,
              style: labelFontStyle };
            label.text = trimText(valueFormat(labelValues[skipI]!));
            labels.push(label);
          }
        }
        this.setPresent(true);
        // unattributed values, interpolated mid-animation: the tooltip live region reads the settled ones
        this.root.set({ className: mochartCssClasses['seriesLabels'],
          ariaHidden: accessibility ? 'true' : null });
        this.labels.sync(labels, labelAdapter);
        return;
      }
    }
    this.setPresent(false);
  }
}
