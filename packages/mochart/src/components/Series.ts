import { Renderer, svgEl, ElList } from '../render/index.js';

import { getSeriesPositionData } from '../utils/SeriesPositions.js';
import { getLineGenerator, getRangeLineGenerator, getAreaGenerator, getColumnGenerator, getSpanRuns, getSpanRunPath, getSpanOpacityFraction } from '../utils/SeriesShapes.js';
import { getSeriesColorGenerator, usesCategoryIndexColor } from '../utils/SeriesColors.js';
import { getSeriesFocusPercentage } from '../utils/SeriesFocus.js';
import { getSeriesTitle } from '../utils/SeriesTitle.js';
import { seriesIsInteractive } from '../utils/RovingFocus.js';
import { mochartCssClasses } from '../utils/ChartDom.js';
import { areArraysAndEqual, translateObject, isHoverPointer } from '../utils/utils.js';
import { NONE, RENDERER_AREA, RENDERER_LINE, RENDERER_BAR, RENDERER_SPAN, SCALE_ORDINAL, MISSING_VALUE_MODE_CONNECT } from '../config/core/constants.js';
import { getSeriesFillColor, getSeriesStrokeColor } from '../utils/SeriesColors.js';
import { getGradientReference, getPatternReference } from '../utils/svgUtils.js';
import { getFocusStyle, getCategoryFocusPercentage } from '../utils/FocusValue.js';

import SeriesErrorBars from './SeriesErrorBars.js';
import SeriesMarkers from './SeriesMarkers.js';
import SeriesLabels from './SeriesLabels.js';
import type { El, ElListAdapter } from '../render/index.js';
import type { ColorPaletteConfig, CategoryAxisConfig, FontConfig } from '../types/config.js';
import type { EnhancedSeriesConfig } from '../types/enhanced.js';
import type { FocusData } from '../types/animation.js';
import type { AxisScale, CategoryAxisData, NullableDomain, SeriesDomainObject, SeriesPositionData, SeriesValueObject, StackData } from '../types/data.js';
import type { LayoutInfo } from '../types/layout.js';
import { CategoryShapeCache } from '../utils/CategoryShapes.js';
import type { CategoryShape } from '../utils/CategoryShapes.js';

const noOp = () => {};
const noOpCategory = (_categoryIndex: number) => {};

interface SeriesFocusUpdate {
  seriesId?: string | null;
  categoryIndex?: number | null;
  pin?: boolean;
}

interface SeriesProps {
  categoryAxisConfig: CategoryAxisConfig;
  colorPaletteConfig: ColorPaletteConfig;
  chartFont: FontConfig;
  seriesConfig: EnhancedSeriesConfig;
  seriesIndex: number;
  stackData: StackData;
  seriesLayoutInfo: LayoutInfo;
  focusData: FocusData | null;
  categoryValueData: CategoryAxisData['valueData'];
  /** null for a span series, which has no value axis. */
  valueAxisScale: AxisScale | null;
  /** The widest plot.clipOverflow side: how far past the plot a clipped position must lie. */
  clipOverflow: number;
  rawValueAxisDomain: NullableDomain;
  rawDomains: SeriesDomainObject;
  filteredValues: SeriesValueObject;
  gradientIdMap: Record<string, string>;
  patternIdMap: Record<string, string>;
  onFocus: (focus: SeriesFocusUpdate) => void;
  /** Reports shape clicks up to the chart's `onSeriesClick`; null when that callback is unset. */
  onSeriesShapeClick: ((seriesId: string, categoryIndex: number, event: Event) => void) | null;
  /** When true, the decorative series geometry is hidden from assistive tech. */
  accessibility: boolean;
  /** Whether this series holds the container's roving tab stop. */
  tabStop: boolean;
}

interface SeriesState {
  seriesPositionData: SeriesPositionData | null;
  onSeriesEnter: (event: Event) => void;
  onSeriesLeave: () => void;
  onSeriesClick: (event: Event) => void;
  onCategoryEnter: (categoryIndex: number) => void;
  onCategoryLeave: (categoryIndex: number) => void;
  onCategoryClick: (categoryIndex: number, event: Event) => void;
}

interface BarHandle { root: El }

const barAdapter: ElListAdapter<CategoryShape, BarHandle> = {
  key: (bar: CategoryShape) => bar.key,
  create: () => ({ root: svgEl('path') }),
  update: (handle: BarHandle, bar: CategoryShape) => {
    handle.root.set(bar.attrs);
  }
};

interface SpanShape { key: string; attrs: Record<string, unknown> }

const spanAdapter: ElListAdapter<SpanShape, BarHandle> = {
  key: (span: SpanShape) => span.key,
  create: () => ({ root: svgEl('path') }),
  update: (handle: BarHandle, span: SpanShape) => {
    handle.root.set(span.attrs);
  }
};

export default class Series extends Renderer<SeriesProps, SeriesState> {
  root = svgEl('g');
  shape = this.elSlot(this.root);
  rangeShape = this.elSlot(this.root); // second line of a ranged line series
  errorBars = this.slot(this.root); // declaration order fixes DOM order: shape, then error bars, then markers/labels above them
  markers = this.slot(this.root);
  labels = this.slot(this.root);
  barsGroup = svgEl('g');
  bars = new ElList<CategoryShape, BarHandle>(this.barsGroup.node, null);
  spansGroup = svgEl('g');
  spans = new ElList<SpanShape, BarHandle>(this.spansGroup.node, null);
  barShapes = new CategoryShapeCache('seriesBar', () => this.state);
  // leave mirrors the enter that actually fired: an ignored touch enter must not clear focus set elsewhere
  hoverActive = false;

  constructor() {
    super();
    this.state = { seriesPositionData: null, onSeriesEnter: noOp, onSeriesLeave: noOp, onSeriesClick: noOp,
      onCategoryEnter: noOpCategory, onCategoryLeave: noOpCategory, onCategoryClick: noOpCategory };
  }

  derive(props: SeriesProps, _state: SeriesState, prevProps: SeriesProps | null): Partial<SeriesState> | null {
    if (prevProps === null) {
      const initial = this.computeSeriesPositionData(props);
      return { ...initial, ...this.buildEventListeners(props) };
    }
    const { categoryAxisConfig, seriesConfig, focusData, onFocus, onSeriesShapeClick, categoryValueData, valueAxisScale, filteredValues } = props;
    let categoryFocusChanged = false;
    let seriesFocusChanged = false;
    if (focusData !== prevProps.focusData) {
      if (focusData === null || prevProps.focusData === null) {
        categoryFocusChanged = true;
        seriesFocusChanged = true;
      }
      else {
        categoryFocusChanged = focusData.focusedCategoryIndex !== prevProps.focusData.focusedCategoryIndex;
        seriesFocusChanged = focusData.focusedSeriesId !== prevProps.focusData.focusedSeriesId;
      }
    }
    const oldValueAxisScale = prevProps.valueAxisScale;
    let valueAxisScaleChanged = false;
    if (valueAxisScale !== oldValueAxisScale) {
      if (valueAxisScale === null || oldValueAxisScale === null) {
        valueAxisScaleChanged = true;
      }
      else {
        valueAxisScaleChanged = !areArraysAndEqual(valueAxisScale.domain(), oldValueAxisScale.domain()) ||
                                 !areArraysAndEqual(valueAxisScale.range(), oldValueAxisScale.range());
      }
    }

    let delta: Partial<SeriesState> = {};
    let updateState = false;
    let positionsChanged = false;
    if (categoryAxisConfig !== prevProps.categoryAxisConfig || seriesConfig !== prevProps.seriesConfig ||
      categoryValueData !== prevProps.categoryValueData || valueAxisScaleChanged || filteredValues !== prevProps.filteredValues) {
      delta = this.computeSeriesPositionData(props);
      positionsChanged = true;
      updateState = true;
    }
    if (positionsChanged || categoryFocusChanged || seriesFocusChanged || onFocus !== prevProps.onFocus || onSeriesShapeClick !== prevProps.onSeriesShapeClick) {
      delta = { ...delta, ...this.buildEventListeners(props) };
      updateState = true;
    }
    return updateState ? delta : null;
  }

  buildEventListeners(props: SeriesProps): Pick<SeriesState, 'onSeriesEnter' | 'onSeriesLeave' | 'onSeriesClick' | 'onCategoryEnter' | 'onCategoryLeave' | 'onCategoryClick'> {
    const { seriesConfig, onFocus, onSeriesShapeClick } = props;
    // a follower series (followSeries) focuses as its leader, so clicking a
    // candlestick wick focuses (and toggles) the whole candle
    const seriesId = seriesConfig.followSeries ?? seriesConfig.id;

    let onSeriesEnter: SeriesState['onSeriesEnter'] = noOp;
    let onSeriesLeave = noOp;
    let onSeriesClick: SeriesState['onSeriesClick'] = noOp;
    let onCategoryEnter = noOpCategory;
    let onCategoryLeave = noOpCategory;
    let onCategoryClick: SeriesState['onCategoryClick'] = noOpCategory;

    if (seriesConfig.focusOnHover) {
      onSeriesEnter = (event: Event) => { if (isHoverPointer(event)) { this.hoverActive = true; onFocus({ seriesId }); } };
      onSeriesLeave = () => { if (this.hoverActive) { this.hoverActive = false; onFocus({ seriesId: null }); } };
      if (seriesConfig.focusCategoryOnHover) {
        onCategoryEnter = (categoryIndex: number) => { onFocus({ seriesId, categoryIndex }); };
        onCategoryLeave = (_categoryIndex: number) => { onFocus({ seriesId: null, categoryIndex: null }); };
      }
      else {
        onCategoryEnter = (_categoryIndex: number) => { onFocus({ seriesId }); };
        onCategoryLeave = (_categoryIndex: number) => { onFocus({ seriesId: null }); };
      }
    }
    else if (seriesConfig.focusCategoryOnHover) {
      onCategoryEnter = (categoryIndex: number) => { onFocus({ categoryIndex }); };
      onCategoryLeave = (_categoryIndex: number) => { onFocus({ categoryIndex: null }); };
    }
    // clicks pin the focus per the focus*OnClick configs (hover only previews it, and a click on the
    // pinned value releases it), and (independently) report up to onSeriesClick when it is set (the same pattern as PieSeries)
    if (seriesConfig.focusOnClick || onSeriesShapeClick !== null) {
      onSeriesClick = (event: Event) => {
        if (seriesConfig.focusOnClick) {
          onFocus({ seriesId, pin: true });
        }
        onSeriesShapeClick?.(seriesId, -1, event);
      };
      onCategoryClick = (categoryIndex: number, event: Event) => {
        if (seriesConfig.focusOnClick) {
          onFocus(seriesConfig.focusCategoryOnClick ? { seriesId, categoryIndex, pin: true } : { seriesId, pin: true });
        }
        else if (seriesConfig.focusCategoryOnClick) {
          onFocus({ categoryIndex, pin: true });
        }
        onSeriesShapeClick?.(seriesId, categoryIndex, event);
      };
    }
    else if (seriesConfig.focusCategoryOnClick) {
      onCategoryClick = (categoryIndex: number) => { onFocus({ categoryIndex, pin: true }); };
    }

    return { onSeriesEnter, onSeriesLeave, onSeriesClick, onCategoryEnter, onCategoryLeave, onCategoryClick };
  }

  onKeyDown = (event: Event) => {
    const { key } = event as KeyboardEvent;
    if (key === 'Enter' || key === ' ') {
      event.preventDefault();
      // activation is the focus toggle / onSeriesClick only: the tooltip belongs to the plot rect
      this.state.onSeriesClick(event);
    }
  }

  computeSeriesPositionData(props: SeriesProps): Pick<SeriesState, 'seriesPositionData'> {
    const { categoryAxisConfig, seriesConfig, categoryValueData, valueAxisScale, filteredValues, seriesLayoutInfo, clipOverflow } = props;
    const seriesPositionData = filteredValues.plain !== null && valueAxisScale !== null ? getSeriesPositionData(categoryAxisConfig, seriesConfig, categoryValueData, valueAxisScale, filteredValues, seriesLayoutInfo, clipOverflow) : null;
    return {
      seriesPositionData
    };
  }

  create() {
    return this.root.node;
  }

  /** One path per run of neighboring categories with the same value, across the series' lane, at opacities scaled by the value. */
  syncSpans(fill: unknown, stroke: unknown, strokeWidth: unknown, strokeDasharray: unknown, strokeOpacity: number, fillOpacity: number) {
    const { categoryAxisConfig, seriesConfig, categoryValueData, filteredValues, seriesLayoutInfo } = this.props;
    const { inverted, valueExtent } = seriesLayoutInfo;
    const { seriesGroupConfig } = seriesConfig;
    const { onSeriesEnter, onSeriesLeave, onSeriesClick } = this.state;
    // the series in a group split the plot into lanes, the first series' lane at the top (at the left when inverted)
    const laneCount = seriesGroupConfig?.subSlotCount ?? 1;
    const laneIndex = seriesGroupConfig?.subSlotIndicesById?.[seriesConfig.id] ?? 0;
    const laneExtent = valueExtent / Math.max(1, laneCount);
    const laneStart = laneIndex * laneExtent;
    const { spacingInfo, positions } = categoryValueData;
    const singleSlotExtent = spacingInfo.categoryValueExtent / Math.max(0.01, 1 - categoryAxisConfig.categoryPaddingFraction.outer);
    const runs = getSpanRuns(filteredValues.plain!, positions, categoryAxisConfig.scale === SCALE_ORDINAL,
      seriesConfig.missingValueMode === MISSING_VALUE_MODE_CONNECT, singleSlotExtent);
    const shapes: SpanShape[] = runs.map((run, i) => {
      const fraction = getSpanOpacityFraction(run.value);
      return { key: String(i), attrs: { d: getSpanRunPath(run, laneStart, laneStart + laneExtent, inverted),
        className: mochartCssClasses['seriesSpan'], fill, fillOpacity: fillOpacity * fraction,
        stroke, strokeWidth, strokeDasharray, strokeOpacity: strokeOpacity * fraction,
        onPointerEnter: onSeriesEnter, onPointerLeave: onSeriesLeave, onClick: onSeriesClick } };
    });
    this.shape.set('spans', () => this.spansGroup);
    this.spans.sync(shapes, spanAdapter);
  }

  sync() {
    const { colorPaletteConfig, seriesConfig, seriesIndex, stackData, seriesLayoutInfo, focusData, valueAxisScale, rawValueAxisDomain, filteredValues, rawDomains, gradientIdMap, patternIdMap } = this.props;
    const { seriesPositionData, onSeriesEnter, onSeriesLeave, onSeriesClick, onCategoryEnter, onCategoryLeave, onCategoryClick } = this.state;

    const seriesId = seriesConfig.id;

    const span = seriesConfig.renderer === RENDERER_SPAN;
    // a span series draws from its values and the category positions, with no value axis positions
    if (filteredValues.plain !== null && (seriesPositionData !== null || span) && focusData !== null) {
      const { inverted } = seriesLayoutInfo;
      const { categoryFocusPercentages, valueAxisFocusPercentages, seriesFocusPercentages } = focusData;
      const seriesFocusPercentage = getSeriesFocusPercentage(seriesConfig, valueAxisFocusPercentages, seriesFocusPercentages);

      const seriesStrokeColor = getSeriesStrokeColor(colorPaletteConfig, seriesConfig, seriesIndex, seriesFocusPercentage);
      let seriesFillColor = seriesConfig.renderer === RENDERER_LINE ? 'none' : getSeriesFillColor(colorPaletteConfig, seriesConfig, seriesIndex, seriesFocusPercentage);
      let seriesColorGenerator = null;
      if (seriesConfig.colorProperty !== NONE) {
        seriesColorGenerator = getSeriesColorGenerator(seriesConfig, rawDomains, filteredValues);
      }
      const { strokeWidth: seriesStrokeWidth, strokeDashArray: seriesStrokeDashArray, strokeOpacity: seriesStrokeOpacity, fillOpacity: seriesFillOpacity } = getFocusStyle(seriesFocusPercentage, seriesConfig.shapeStyle);

      if (span || seriesPositionData === null) {
        this.syncSpans(seriesFillColor, seriesStrokeColor, seriesStrokeWidth, seriesStrokeDashArray, seriesStrokeOpacity, seriesFillOpacity);
        this.rangeShape.set(null);
      }
      else if (seriesConfig.renderer === RENDERER_LINE) {
        const lineGenerator = getLineGenerator(seriesConfig, seriesPositionData, inverted);
        this.shape.set('line', () => svgEl('path'))!.set({
          d: lineGenerator(), className: mochartCssClasses['seriesLine'], strokeWidth: seriesStrokeWidth,
          strokeDasharray: seriesStrokeDashArray, stroke: seriesStrokeColor, strokeOpacity: seriesStrokeOpacity, fill: seriesFillColor,
          onPointerEnter: onSeriesEnter, onPointerLeave: onSeriesLeave, onClick: onSeriesClick });
        if (seriesConfig.rangeProperty !== NONE) { // a ranged line series draws its rangeProperty bound as a second line
          const rangeLineGenerator = getRangeLineGenerator(seriesConfig, seriesPositionData, inverted);
          this.rangeShape.set('line', () => svgEl('path'))!.set({
            d: rangeLineGenerator(), className: mochartCssClasses['seriesLine'], strokeWidth: seriesStrokeWidth,
            strokeDasharray: seriesStrokeDashArray, stroke: seriesStrokeColor, strokeOpacity: seriesStrokeOpacity, fill: seriesFillColor,
            onPointerEnter: onSeriesEnter, onPointerLeave: onSeriesLeave, onClick: onSeriesClick });
        }
        else {
          this.rangeShape.set(null);
        }
      }
      else if (seriesConfig.renderer === RENDERER_AREA) {
        if (seriesConfig.pattern !== NONE) {
          seriesFillColor = getPatternReference(patternIdMap[seriesConfig.id]);
        }
        else if (seriesConfig.gradient !== NONE) {
          seriesFillColor = getGradientReference(gradientIdMap[seriesConfig.gradient]);
        }
        const areaGenerator = getAreaGenerator(seriesConfig, seriesPositionData, inverted);
        this.shape.set('area', () => svgEl('path'))!.set({
          d: areaGenerator(), className: mochartCssClasses['seriesArea'], strokeWidth: seriesStrokeWidth,
          strokeDasharray: seriesStrokeDashArray,
          stroke: seriesStrokeColor, strokeOpacity: seriesStrokeOpacity, fill: seriesFillColor, fillOpacity: seriesFillOpacity,
          onPointerEnter: onSeriesEnter, onPointerLeave: onSeriesLeave, onClick: onSeriesClick });
        this.rangeShape.set(null);
      }
      else if (seriesConfig.renderer === RENDERER_BAR) {
        const bars: CategoryShape[] = [];
        const columnGenerator = getColumnGenerator(seriesConfig, seriesPositionData, inverted, stackData);
        let barStrokeColor = seriesStrokeColor;
        let barFillColor = seriesFillColor;
        const patterned = seriesConfig.pattern !== NONE;
        if (patterned) {
          barFillColor = getPatternReference(patternIdMap[seriesConfig.id]);
        }
        else if (seriesConfig.gradient !== NONE) {
          barFillColor = getGradientReference(gradientIdMap[seriesConfig.gradient]);
        }
        // any state may name categoryIndex, and the state in force changes with the focus, so all three decide
        const hasDifferentStrokeColors = usesCategoryIndexColor(seriesConfig.shapeStyle, 'strokeColor');
        const hasDifferentFillColors = usesCategoryIndexColor(seriesConfig.shapeStyle, 'fillColor');
        const hasDifferentColors = hasDifferentStrokeColors || hasDifferentFillColors;
        let focusPercentage;
        const { skipped, skipCategoryIndexMap } = seriesPositionData;

        for (let i = 0; i < seriesPositionData.length; i++) {
          if (seriesPositionData.getDefined(null, i)) {
            // Positions may be compacted, but focus and color values stay
            // indexed by the raw category index.
            const skipI = skipped ? skipCategoryIndexMap[i] : i;
            focusPercentage = getCategoryFocusPercentage(categoryFocusPercentages[skipI], seriesFocusPercentage);
            if (seriesColorGenerator !== null) {
              // null = colorScale.missing is null: keep the series' own colors
              const generatedColor = seriesColorGenerator(skipI);
              barStrokeColor = generatedColor !== null ? generatedColor : seriesStrokeColor;
              if (!patterned) {
                barFillColor = generatedColor !== null ? generatedColor : seriesFillColor;
              }
            }
            else if (hasDifferentColors) {
              // the non-categoryIndex member still follows the per-bar focus, like the branch below
              const categoryFocused = focusPercentage !== seriesFocusPercentage;
              if (hasDifferentStrokeColors) {
                barStrokeColor = getSeriesStrokeColor(colorPaletteConfig, seriesConfig, seriesIndex, focusPercentage, null, skipI);
              }
              else {
                barStrokeColor = categoryFocused ? getSeriesStrokeColor(colorPaletteConfig, seriesConfig, seriesIndex, focusPercentage) : seriesStrokeColor;
              }
              if (!patterned) {
                if (hasDifferentFillColors) {
                  barFillColor = getSeriesFillColor(colorPaletteConfig, seriesConfig, seriesIndex, focusPercentage, null, skipI);
                }
                else if (seriesConfig.gradient === NONE) {
                  barFillColor = categoryFocused ? getSeriesFillColor(colorPaletteConfig, seriesConfig, seriesIndex, focusPercentage) : seriesFillColor;
                }
              }
            }
            else if (focusPercentage !== seriesFocusPercentage) {
              barStrokeColor = getSeriesStrokeColor(colorPaletteConfig, seriesConfig, seriesIndex, focusPercentage);
              if (seriesConfig.gradient === NONE && !patterned) {
                barFillColor = getSeriesFillColor(colorPaletteConfig, seriesConfig, seriesIndex, focusPercentage);
              }
            }
            else {
              barStrokeColor = seriesStrokeColor;
              if (seriesConfig.gradient === NONE && !patterned) {
                barFillColor = seriesFillColor;
              }
            }
            const { strokeWidth: barStrokeWidth, strokeDashArray: barStrokeDashArray, strokeOpacity: barStrokeOpacity, fillOpacity: barFillOpacity } = getFocusStyle(focusPercentage, seriesConfig.shapeStyle);
            const bar = this.barShapes.get(skipI);
            bar.attrs = { d: columnGenerator(i), className: bar.className,
              onPointerEnter: bar.onPointerEnter, onPointerLeave: bar.onPointerLeave, onClick: bar.onClick,
              stroke: barStrokeColor, strokeWidth: barStrokeWidth, strokeOpacity: barStrokeOpacity,
              strokeDasharray: barStrokeDashArray, fill: barFillColor, fillOpacity: barFillOpacity };
            bars.push(bar);
          }
        }
        this.shape.set('bars', () => this.barsGroup);
        this.bars.sync(bars, barAdapter);
        this.rangeShape.set(null);
      }
      else {
        // RENDERER_NONE (or anything unrecognized) renders no shape
        this.shape.set(null);
        this.rangeShape.set(null);
      }

      this.setPresent(true);
      // followers stay pointer-only, because their clicks route to the leader
      const interactive = seriesIsInteractive(this.props.accessibility, seriesConfig, this.props.onSeriesShapeClick);
      this.root.set({ className: mochartCssClasses['series'] + seriesId,
        ariaHidden: this.props.accessibility && !interactive ? 'true' : null,
        dataSeriesId: interactive ? seriesId : null,
        tabindex: interactive ? (this.props.tabStop ? '0' : '-1') : null,
        role: interactive ? 'button' : null,
        ariaLabel: interactive ? getSeriesTitle(seriesConfig) : null,
        onKeyDown: interactive ? this.onKeyDown : null,
        cursor: seriesConfig.showPointer ? 'pointer' : null, // inherited: covers bars, markers, labels and paths
        transform: translateObject(seriesLayoutInfo) });
      if (seriesPositionData === null || valueAxisScale === null) {
        // a span series draws no error bars, markers or labels
        this.errorBars.set(null);
        this.markers.set(null);
        this.labels.set(null);
        return;
      }
      this.errorBars.set(SeriesErrorBars, { colorPaletteConfig, seriesConfig, seriesIndex,
        seriesPositionData, valueAxisScale, clipOverflow: this.props.clipOverflow, filteredValues, inverted, focusData });
      this.markers.set(SeriesMarkers, { colorPaletteConfig, seriesConfig, seriesPositionData,
        filteredValues, rawDomains, inverted, seriesIndex,
        focusData, onCategoryEnter, onCategoryLeave, onCategoryClick });
      this.labels.set(SeriesLabels, { colorPaletteConfig, seriesConfig,
        rawValueAxisDomain, seriesPositionData, filteredValues, inverted,
        focusData, onCategoryEnter, onCategoryLeave, onCategoryClick, seriesIndex,
        accessibility: this.props.accessibility, chartFont: this.props.chartFont });
    }
    else {
      this.setPresent(false);
    }
  }
}
