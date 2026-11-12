import { partialStyle } from './shared.js';

const lineMembers = ['strokeColor', 'strokeOpacity', 'strokeWidth', 'strokeDashArray'];

export default function getDescriptions() {
  return {
    visible: 'whether or not crosshairs should be shown for the focused category or series and for the category the tooltip shows',
    categoryLine: {
      description: 'the crosshair lines shown for the focused category and for the category the tooltip shows',
      properties: {
        visible: 'whether or not these crosshair lines should be shown',
        style: partialStyle('the style of these crosshair lines', lineMembers)
      }
    },
    seriesLine: {
      description: 'the crosshair lines shown for the focused series',
      properties: {
        visible: 'whether or not these crosshair lines should be shown',
        style: partialStyle('the style of these crosshair lines', lineMembers)
      }
    },
    showBehindTooltip: 'whether to show the crosshair lines for sections where they are overlapped by the tooltip'
  };
}
