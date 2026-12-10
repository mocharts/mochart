import { Renderer, svgEl, textEl } from '../render/index.js';

import { mochartCssClasses } from '../utils/ChartDom.js';
import { layoutInfoExtentChanged } from '../layout/LayoutInfo.js';
import { getTruncatedText, TruncationTracker, TruncationTooltip } from '../utils/TextTruncation.js';
import { SCALE_ORDINAL } from '../config/core/constants.js';
import { getMinorTickLabel } from '../config/core/minorConfig.js';
import { translate } from '../utils/utils.js';
import { getClipPathReference } from '../utils/svgUtils.js';
import { getAxisFocusStyle } from '../utils/FocusValue.js';
import { styleToAttributes } from '../utils/style.js';
import { fontStylesEqual, resolveFontStyle } from '../utils/font.js';
import { axisTicksTextGroup } from '../utils/TextWidthCache.js';
import type { TextWidthCache } from '../utils/TextWidthCache.js';
import Background from './Background.js';
import { getPassTicks } from './AxisLines.js';
import type { PassTick } from './AxisLines.js';
import type { El, TextEl } from '../render/index.js';
import type { MinorTickLabel, MinorTickLabelSource } from '../config/core/minorConfig.js';
import type { AxisConfigBase, CategoryAxisConfig, FontConfig, TickLabelTruncationConfig } from '../types/config.js';
import type { FontInlineStyle } from '../utils/font.js';
import type { EnhancedValueAxisConfig } from '../types/enhanced.js';
import type { AxisTick } from '../types/data.js';
import type { AxisLayoutInfo, SpacingLayoutInfo } from '../types/layout.js';
import type { FocusPercentage } from '../types/animation.js';
import type { TruncationDataValue, TruncationState } from '../utils/TextTruncation.js';
import type { Anchor } from '../config/core/constants.js';

const emptyArray: string[] = [];
const emptyNumbers: number[] = [];
const emptyPassTicks: PassTick[] = [];
const hiddenStyle = { visibility: 'hidden' };

type AxisDisplayConfig = Omit<AxisConfigBase, 'tickLabel' | 'minorTickLabel'> &
  Pick<CategoryAxisConfig, 'scale'> &
  MinorTickLabelSource &
  Partial<Pick<EnhancedValueAxisConfig, 'useSeriesFocus'>>;

interface AxisTickLabelsProps {
  front: boolean;
  fontsVersion: number;
  textWidthCache: TextWidthCache;
  textGroup: string;
  axisConfig: AxisDisplayConfig;
  axisLayoutInfo: AxisLayoutInfo;
  plotLayoutInfo: SpacingLayoutInfo;
  axisTicks: AxisTick[];
  /** The tick count labels to draw hidden for measuring (see CategoryAxisData.tickCountLabels). */
  tickCountLabels: string[];
  tickSpacing: number | null;
  minorTickSpacing: number | null;
  tickLabelClipPathUniqueId?: string;
  minorTickLabelClipPathUniqueId?: string;
  axisFocusPercentage: FocusPercentage;
  seriesFocusPercentage: FocusPercentage;
  accessibility: boolean;
  chartFont: FontConfig;
}
type AxisTickLabelsState = TruncationState;
type SizeLabelEl = El & { textHandle: El; valueHandle: TextEl };
interface TickLabelHandle { root: El; text: El; value: TextEl; tooltip: TruncationTooltip }
interface TickCountLabelHandle { root: El; text: El; value: TextEl }

/** The kinds of label a pass draws: those visible in the config and drawn in front or behind like the pass. */
function getPasses(props: AxisTickLabelsProps): { majorPass: boolean; minorPass: boolean; minorTickLabel: MinorTickLabel } {
  const { front, axisConfig } = props;
  const minorTickLabel = getMinorTickLabel(axisConfig);
  return {
    majorPass: front === axisConfig.tickLabel.front && axisConfig.tickLabel.visible,
    minorPass: front === minorTickLabel.front && minorTickLabel.visible,
    minorTickLabel
  };
}

function labelsChanged<T>(oldLabels: T[], newLabels: T[]): boolean {
  if (oldLabels.length !== newLabels.length) {
    return true;
  }
  for (let i = 0; i < newLabels.length; i++) {
    if (oldLabels[i] !== newLabels[i]) {
      return true;
    }
  }
  return false;
}

/** The room a kind of label truncates to: its share of the axis when parallel, else a fraction of the plot inside its margin and padding. */
function getTruncationLength(truncation: TickLabelTruncationConfig | undefined, parallel: boolean, tickSpacing: number | null, vertical: boolean, plotLayoutInfo: SpacingLayoutInfo): number {
  if (truncation === undefined || !truncation.enabled) {
    return Infinity;
  }
  if (parallel) {
    return tickSpacing ?? 0;
  }
  return Math.max(truncation.minLength, truncation.maxFraction * (vertical ? plotLayoutInfo.paddingBounds.width : plotLayoutInfo.paddingBounds.height));
}

export default class AxisTickLabels extends Renderer<AxisTickLabelsProps, AxisTickLabelsState> {
  root = svgEl('g');
  background = this.slot(this.root);
  minorBackground = this.slot(this.root);
  tickLabelsGroup = svgEl('g');
  tickLabels = this.elList<PassTick, TickLabelHandle>(this.tickLabelsGroup);
  sizeTickLabel = this.elSlot(this.tickLabelsGroup);
  minorSizeTickLabel = this.elSlot(this.tickLabelsGroup);
  tickCountLabels = this.elList<string, TickCountLabelHandle>(this.tickLabelsGroup);
  truncation = new TruncationTracker();
  // rebuilt only when the ticks or the pass change; sync runs every focus-tween frame
  passTicks = emptyPassTicks;
  tickLabelStrings = emptyArray;
  truncationTexts: string | string[] = emptyArray;
  truncationLengths: number | number[] = emptyNumbers;
  truncatedLabels = emptyArray;
  truncatedLabelsSource: { labels: string[]; texts: string | string[]; data: TruncationDataValue } | null = null;
  tickTextStyle: Record<string, unknown> | null = null;
  hiddenTickTextStyle: Record<string, unknown> | null = null;
  sizeTickTextStyle: Record<string, unknown> | null = null;
  tickTextFontStyle: FontInlineStyle | null | undefined = undefined;
  minorTickTextStyle: Record<string, unknown> | null = null;
  hiddenMinorTickTextStyle: Record<string, unknown> | null = null;
  minorSizeTickTextStyle: Record<string, unknown> | null = null;
  minorTickTextFontStyle: FontInlineStyle | null | undefined = undefined;

  constructor() {
    super();
    this.state = { truncationData: null };
  }

  derive(props: AxisTickLabelsProps, _state: AxisTickLabelsState, prevProps: AxisTickLabelsProps | null): Partial<AxisTickLabelsState> | null {
    const { majorPass, minorPass, minorTickLabel } = getPasses(props);
    const { axisConfig, axisLayoutInfo, plotLayoutInfo, axisTicks, tickSpacing, minorTickSpacing } = props;
    const majorTruncation = majorPass ? axisConfig.tickLabel.truncation : undefined;
    const minorTruncation = minorPass ? minorTickLabel.truncation : undefined;
    const truncationEnabled = majorTruncation?.enabled === true || minorTruncation?.enabled === true;
    const previousLabels = this.tickLabelStrings;
    const previousLengths = this.truncationLengths;
    if (prevProps === null || axisTicks !== prevProps.axisTicks || axisConfig !== prevProps.axisConfig || props.front !== prevProps.front) {
      this.passTicks = getPassTicks(axisTicks, majorPass, minorPass);
      this.tickLabelStrings = this.passTicks.map(({ tick }) => String(tick.label));
      // each kind truncates with its own text; one text serves when only one kind is drawn
      this.truncationTexts = majorPass && minorPass && this.passTicks.some(({ tick }) => tick.minor === true)
        ? this.passTicks.map(({ tick }) => (tick.minor === true ? minorTruncation?.text : majorTruncation?.text) ?? '')
        : (minorPass && !majorPass ? minorTruncation?.text : majorTruncation?.text) ?? '';
    }
    if (truncationEnabled) {
      const { vertical } = axisLayoutInfo;
      const majorLength = getTruncationLength(majorTruncation, axisLayoutInfo.tickLabelParallel, tickSpacing, vertical, plotLayoutInfo);
      const minorLength = getTruncationLength(minorTruncation, axisLayoutInfo.minorTickLabelParallel, minorTickSpacing, vertical, plotLayoutInfo);
      this.truncationLengths = majorLength === minorLength ? majorLength : this.passTicks.map(({ tick }) => tick.minor === true ? minorLength : majorLength);
    }
    if (prevProps === null) {
      return this.truncation.mount(truncationEnabled);
    }

    let truncationChanged = false;
    let truncationReset = false;
    let dataIntact = true;
    if (truncationEnabled) {
      const sizeChanged = layoutInfoExtentChanged(prevProps.axisLayoutInfo, axisLayoutInfo) ||
        layoutInfoExtentChanged(prevProps.plotLayoutInfo, plotLayoutInfo) ||
        axisLayoutInfo.totalTitleSize !== prevProps.axisLayoutInfo.totalTitleSize || axisLayoutInfo.totalTickLabelSize !== prevProps.axisLayoutInfo.totalTickLabelSize ||
        axisLayoutInfo.totalMinorTickLabelSize !== prevProps.axisLayoutInfo.totalMinorTickLabelSize ||
        axisLayoutInfo.tickLabelParallel !== prevProps.axisLayoutInfo.tickLabelParallel || axisLayoutInfo.minorTickLabelParallel !== prevProps.axisLayoutInfo.minorTickLabelParallel ||
        tickSpacing !== prevProps.tickSpacing || minorTickSpacing !== prevProps.minorTickSpacing ||
        (Array.isArray(previousLengths) && Array.isArray(this.truncationLengths) ? labelsChanged(previousLengths, this.truncationLengths) : previousLengths !== this.truncationLengths);
      // a fitted prefix belongs to the font it was measured in and to the text that replaced its tail: either changing starts over from the full label
      truncationReset = props.fontsVersion !== prevProps.fontsVersion;
      if (!truncationReset && (axisConfig !== prevProps.axisConfig || props.chartFont !== prevProps.chartFont)) {
        const { majorPass: prevMajorPass, minorPass: prevMinorPass, minorTickLabel: prevMinorTickLabel } = getPasses(prevProps);
        truncationReset = majorTruncation?.text !== (prevMajorPass ? prevProps.axisConfig.tickLabel.truncation?.text : undefined) ||
          minorTruncation?.text !== (prevMinorPass ? prevMinorTickLabel.truncation?.text : undefined) ||
          !fontStylesEqual(resolveFontStyle(axisConfig.tickLabel.font, props.chartFont), resolveFontStyle(prevProps.axisConfig.tickLabel.font, prevProps.chartFont)) ||
          !fontStylesEqual(resolveFontStyle(minorTickLabel.font, props.chartFont), resolveFontStyle(prevMinorTickLabel.font, prevProps.chartFont));
      }
      truncationChanged = sizeChanged || truncationReset || (previousLabels !== this.tickLabelStrings && labelsChanged(previousLabels, this.tickLabelStrings));
      dataIntact = Array.isArray(this.truncation.data) && this.passTicks.length === this.truncation.data.length;
    }
    return this.truncation.prepare(truncationEnabled, truncationChanged, truncationReset, dataIntact,
      truncationChanged ? this.tickLabelStrings : undefined);
  }

  getTruncatedLabels(truncationEnabled: boolean, truncationData: TruncationDataValue): string[] {
    const labels = this.tickLabelStrings;
    if (!truncationEnabled || truncationData === null) {
      return labels;
    }
    const source = this.truncatedLabelsSource;
    const texts = this.truncationTexts;
    if (source === null || source.labels !== labels || source.texts !== texts || source.data !== truncationData) {
      this.truncatedLabels = getTruncatedText(true, texts, labels, truncationData);
      this.truncatedLabelsSource = { labels, texts, data: truncationData };
    }
    return this.truncatedLabels;
  }

  // stable style objects let El.set skip the style diff for every unchanged tick
  updateTickTextStyles(tickLabelAnchor: Anchor, fontStyle: FontInlineStyle | null, minorTickLabelAnchor: Anchor, minorFontStyle: FontInlineStyle | null): void {
    if (this.tickTextStyle === null || this.tickTextStyle.textAnchor !== tickLabelAnchor || this.tickTextFontStyle !== fontStyle) {
      this.tickTextFontStyle = fontStyle;
      this.tickTextStyle = { textAnchor: tickLabelAnchor, ...fontStyle };
      this.hiddenTickTextStyle = { textAnchor: tickLabelAnchor, visibility: hiddenStyle.visibility, ...fontStyle };
      this.sizeTickTextStyle = { ...hiddenStyle, ...fontStyle };
    }
    if (this.minorTickTextStyle === null || this.minorTickTextStyle.textAnchor !== minorTickLabelAnchor || this.minorTickTextFontStyle !== minorFontStyle) {
      this.minorTickTextFontStyle = minorFontStyle;
      this.minorTickTextStyle = { textAnchor: minorTickLabelAnchor, ...minorFontStyle };
      this.hiddenMinorTickTextStyle = { textAnchor: minorTickLabelAnchor, visibility: hiddenStyle.visibility, ...minorFontStyle };
      this.minorSizeTickTextStyle = { ...hiddenStyle, ...minorFontStyle };
    }
  }

  create() {
    this.root.append(this.tickLabelsGroup);
    return this.root.node;
  }

  syncSizeLabel(slot: typeof this.sizeTickLabel, present: boolean, className: string, style: Record<string, unknown> | null, truncationText: string, accessibility: boolean): void {
    if (!present) {
      slot.set(null);
      return;
    }
    const sizeLabel = slot.set('size-label', () => {
      const group = svgEl('g') as SizeLabelEl;
      const text = svgEl('text');
      const value = textEl();
      text.append(value);
      group.append(text);
      group.textHandle = text;
      group.valueHandle = value;
      return group;
    }) as SizeLabelEl;
    // a width probe, not a label: its text is nonsense to read out
    sizeLabel.set({ className, ariaHidden: accessibility ? 'true' : null });
    sizeLabel.textHandle.set({ style });
    sizeLabel.valueHandle.set('W' + truncationText);
  }

  sync() {
    const { axisConfig, axisLayoutInfo, tickCountLabels, tickLabelClipPathUniqueId, minorTickLabelClipPathUniqueId, axisFocusPercentage, seriesFocusPercentage, accessibility, chartFont } = this.props;
    const { truncationData } = this.state;
    const { majorPass, minorPass, minorTickLabel } = getPasses(this.props);
    const { vertical, tickLabelAnchor, tickTextX, tickTextY, minorTickLabelAnchor, minorTickTextX, minorTickTextY } = axisLayoutInfo;

    this.updateTickTextStyles(tickLabelAnchor, resolveFontStyle(axisConfig.tickLabel.font, chartFont), minorTickLabelAnchor, resolveFontStyle(minorTickLabel.font, chartFont));
    const tickTextStyle = this.tickTextStyle!;
    const hiddenTickTextStyle = this.hiddenTickTextStyle!;
    const minorTickTextStyle = this.minorTickTextStyle!;
    const hiddenMinorTickTextStyle = this.hiddenMinorTickTextStyle!;

    const tickTextDY = '0.35em';

    let tickX = 0;
    let tickY = 0;

    const { rotation: tickLabelRotation } = axisConfig.tickLabel;
    const tickRotationTransform = tickLabelRotation === 0 ? null : 'rotate(' + tickLabelRotation + ')';
    const minorTickRotationTransform = minorTickLabel.rotation === 0 ? null : 'rotate(' + minorTickLabel.rotation + ')';

    const majorTruncation = majorPass ? axisConfig.tickLabel.truncation : undefined;
    const minorTruncation = minorPass ? minorTickLabel.truncation : undefined;
    const truncationEnabled = majorTruncation?.enabled === true || minorTruncation?.enabled === true;
    const useSeriesFocus = axisConfig.useSeriesFocus ?? false;
    const tickLabels = this.getTruncatedLabels(truncationEnabled, truncationData);

    // each kind clips to its own rect: the other kind's may not exist, and its rotation and anchor differ
    const clipPath = majorTruncation?.enabled === true && tickLabelClipPathUniqueId ? getClipPathReference(tickLabelClipPathUniqueId) : null;
    const minorClipPath = minorTruncation?.enabled === true && minorTickLabelClipPathUniqueId ? getClipPathReference(minorTickLabelClipPathUniqueId) : null;

    // destructured rather than spread whole: this attribute order is what the golden snapshots record
    const { stroke, strokeOpacity, strokeWidth, strokeDasharray, fill, fillOpacity } = styleToAttributes(
      getAxisFocusStyle(axisFocusPercentage, seriesFocusPercentage, useSeriesFocus, axisConfig.tickLabel.textStyle));
    const minorAttributes = styleToAttributes(getAxisFocusStyle(axisFocusPercentage, seriesFocusPercentage, useSeriesFocus, minorTickLabel.textStyle));

    this.root.set({ className: mochartCssClasses['axisTickLabels'] });
    this.background.set(majorPass ? Background : null, { config: axisConfig.tickLabel, classKey: 'axisTickLabelBackground', spacingRelative: false, spacingLayoutInfo: axisLayoutInfo.tickLabelLayoutInfo });
    // the minor labels' own box, only once there is a minor label to put in it
    const minorPresent = minorPass && this.passTicks.some(({ tick }) => tick.minor === true);
    this.minorBackground.set(minorPresent ? Background : null, { config: minorTickLabel, classKey: 'axisMinorTickLabelBackground', spacingRelative: false, spacingLayoutInfo: axisLayoutInfo.minorTickLabelLayoutInfo });

    this.tickLabels.sync(this.passTicks, {
      key: (passTick) => 'tick-label-' + passTick.index,
      create: () => {
        const root = svgEl('g');
        const text = svgEl('text');
        const value = textEl();
        text.append(value);
        root.append(text);
        return { root, text, value, tooltip: new TruncationTooltip() };
      },
      update: (handle, { tick, index }, i) => {
        const minor = tick.minor === true;
        if (vertical) {
          tickY = tick.position;
        }
        else {
          tickX = tick.position;
        }
        handle.root.set({ className: minor ? mochartCssClasses['axisTickLabel'] + index + ' ' + mochartCssClasses['axisMinorTickLabel'] : mochartCssClasses['axisTickLabel'] + index,
          transform: translate(tickX + (minor ? minorTickTextX : tickTextX), tickY + (minor ? minorTickTextY : tickTextY)), clipPath: minor ? minorClipPath : clipPath });
        // an overlap-hidden label is not read, and a truncated one is read in full
        const fullLabel = this.tickLabelStrings[i];
        const attributes = minor ? minorAttributes : { stroke, strokeOpacity, fill, fillOpacity, strokeWidth, strokeDasharray };
        handle.text.set({ style: tick.hidden ? (minor ? hiddenMinorTickTextStyle : hiddenTickTextStyle) : (minor ? minorTickTextStyle : tickTextStyle), dy: tickTextDY,
          transform: minor ? minorTickRotationTransform : tickRotationTransform,
          stroke: attributes.stroke, strokeOpacity: attributes.strokeOpacity, fill: attributes.fill, fillOpacity: attributes.fillOpacity, strokeWidth: attributes.strokeWidth, strokeDasharray: attributes.strokeDasharray,
          ariaHidden: accessibility && tick.hidden ? 'true' : null,
          ariaLabel: accessibility && !tick.hidden && tickLabels[i] !== fullLabel ? fullLabel : null });
        handle.value.set(tickLabels[i]);
        const tooltipEnabled = (minor ? minorTruncation : majorTruncation)?.tooltipEnabled ?? false;
        handle.tooltip.sync(handle.text, tooltipEnabled && !tick.hidden, fullLabel, tickLabels[i]);
      }
    });

    const ordinal = axisConfig.scale === SCALE_ORDINAL;
    // width probes like the size label: the widest label of each tick set the automatic count could draw
    this.tickCountLabels.sync(majorPass ? tickCountLabels : emptyArray, {
      key: label => label,
      create: () => {
        const root = svgEl('g');
        const text = svgEl('text');
        const value = textEl();
        text.append(value);
        root.append(text);
        return { root, text, value };
      },
      update: (handle, label) => {
        handle.root.set({ className: mochartCssClasses['axisTickCountLabel'], ariaHidden: accessibility ? 'true' : null });
        handle.text.set({ style: this.sizeTickTextStyle });
        handle.value.set(label);
      }
    });
    this.syncSizeLabel(this.sizeTickLabel, ordinal && majorTruncation?.enabled === true, mochartCssClasses['axisSizeTickLabel'], this.sizeTickTextStyle, majorTruncation?.text ?? '', accessibility);
    this.syncSizeLabel(this.minorSizeTickLabel, ordinal && minorPresent && minorTruncation?.enabled === true, mochartCssClasses['axisMinorSizeTickLabel'], this.minorSizeTickTextStyle, minorTruncation?.text ?? '', accessibility);
  }

  measure() {
    if (this.truncation.check) {
      const { textWidthCache, textGroup } = this.props;
      const domElements = this.tickLabelsGroup.node.querySelectorAll<SVGTextContentElement>(getAxisTickLabelsCssSelector());
      // the labels only seed fresh truncation data; an existing entry set is refined in place
      const axisTickLabels = this.truncation.data === null ? this.tickLabelStrings : emptyArray;
      // the major and minor labels each take their font key from the first label of their kind
      const fontKeys: (string | null)[] = [null, null];
      const fontKey = (textElement: SVGTextContentElement, index: number): string => {
        const kind = this.passTicks[index].tick.minor === true ? 1 : 0;
        return fontKeys[kind] ?? (fontKeys[kind] = textWidthCache.fontKey(axisTicksTextGroup(textGroup, kind === 1), textElement));
      };
      this.truncation.update(this, this.truncationTexts, axisTickLabels, this.truncationLengths, domElements, { cache: textWidthCache, fontKey });
    }
  }
}

function getAxisTickLabelsCssSelector() {
  return '.' + mochartCssClasses['axisTickLabel'].split(' ')[0] + ' text';
}
