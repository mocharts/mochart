// Two span series draw on/off states as bands behind a line chart. They share
// a series group, so each takes its own lane of the plot height.
import type { MochartInputConfig } from '@mochart/core';

export const config: MochartInputConfig = {
  version: '1.0.0',
  title: { text: 'Bedroom Overnight' },
  categoryAxis: {
    property: 'time',
    type: 'date',
    scale: 'linear',
    categoryCountPadding: 0,
    tickLabel: { format: '%H:%M' },
    valueFormat: '%H:%M'
  },
  valueAxes: { min: 0, title: { text: 'Voltage (V)' } },
  seriesGroups: [{ id: 'lanes' }],
  series: [
    { property: 'voltage', title: 'Voltage', marker: { shape: null } },
    { property: 'trigger', title: 'Trigger level', curve: { type: 'stepAfter' }, marker: { shape: null } },
    { property: 'occupancy', title: 'Occupancy', renderer: 'span', group: 'lanes', valueText: { 1: 'on', 0: 'off' } },
    { property: 'sound', title: 'Sound activity', renderer: 'span', group: 'lanes', valueText: { 1: 'on', 0: 'off' } }
  ],
  tooltip: { missingValueText: 'unavailable' }
};

export const data = [
  { time: '2026-11-27T21:00:00Z', voltage: 0.45, trigger: 1.5, occupancy: 0, sound: 0 },
  { time: '2026-11-27T21:40:00Z', voltage: 0.35, trigger: 1.5, occupancy: 0, sound: 0 },
  { time: '2026-11-27T22:20:00Z', voltage: 0.43, trigger: 1.5, occupancy: 0, sound: 0 },
  { time: '2026-11-27T23:00:00Z', voltage: 2.33, trigger: 1.5, occupancy: 1, sound: 0 },
  { time: '2026-11-27T23:40:00Z', voltage: 2.56, trigger: 1.5, occupancy: 1, sound: 1 },
  { time: '2026-11-28T00:20:00Z', voltage: 2.21, trigger: 1.5, occupancy: 1, sound: 1 },
  { time: '2026-11-28T01:00:00Z', voltage: 2.54, trigger: 1.5, occupancy: 1, sound: 0 },
  { time: '2026-11-28T01:40:00Z', voltage: 2.3, trigger: 1.5, occupancy: 1, sound: 1 },
  { time: '2026-11-28T02:20:00Z', voltage: 2.52, trigger: 1.8, occupancy: null, sound: 0 },
  { time: '2026-11-28T03:00:00Z', voltage: 0.25, trigger: 1.8, occupancy: 0, sound: 0 },
  { time: '2026-11-28T03:40:00Z', voltage: 2.51, trigger: 1.8, occupancy: 1, sound: 0 },
  { time: '2026-11-28T04:20:00Z', voltage: 2.38, trigger: 1.8, occupancy: 1, sound: 0 },
  { time: '2026-11-28T05:00:00Z', voltage: 2.36, trigger: 1.8, occupancy: 1, sound: 1 },
  { time: '2026-11-28T05:40:00Z', voltage: 2.42, trigger: 1.8, occupancy: 1, sound: 0 },
  { time: '2026-11-28T06:20:00Z', voltage: 2.38, trigger: 1.8, occupancy: 1, sound: 0 },
  { time: '2026-11-28T07:00:00Z', voltage: 2.49, trigger: 1.8, occupancy: 1, sound: 0 },
  { time: '2026-11-28T07:40:00Z', voltage: 0.23, trigger: 1.8, occupancy: 0, sound: 0 },
  { time: '2026-11-28T08:20:00Z', voltage: 0.58, trigger: 1.8, occupancy: 0, sound: 0 },
  { time: '2026-11-28T09:00:00Z', voltage: 0.28, trigger: 1.8, occupancy: 0, sound: 0 }
];

export const altData = [
  { time: '2026-11-27T21:00:00Z', voltage: 0.45, trigger: 1.5, occupancy: 0, sound: 0 },
  { time: '2026-11-27T21:40:00Z', voltage: 0.35, trigger: 1.5, occupancy: 0, sound: 0 },
  { time: '2026-11-27T22:20:00Z', voltage: 0.43, trigger: 1.5, occupancy: 0, sound: 0 },
  { time: '2026-11-27T23:00:00Z', voltage: 2.33, trigger: 1.5, occupancy: 1, sound: 0 },
  { time: '2026-11-27T23:40:00Z', voltage: 2.56, trigger: 1.5, occupancy: 1, sound: 0 },
  { time: '2026-11-28T00:20:00Z', voltage: 2.21, trigger: 1.5, occupancy: 1, sound: 0 },
  { time: '2026-11-28T01:00:00Z', voltage: 2.54, trigger: 1.5, occupancy: 1, sound: 0 },
  { time: '2026-11-28T01:40:00Z', voltage: 2.3, trigger: 1.5, occupancy: 1, sound: 0 },
  { time: '2026-11-28T02:20:00Z', voltage: 2.52, trigger: 1.8, occupancy: null, sound: 0 },
  { time: '2026-11-28T03:00:00Z', voltage: 0.25, trigger: 1.8, occupancy: 0, sound: 1 },
  { time: '2026-11-28T03:40:00Z', voltage: 2.51, trigger: 1.8, occupancy: 1, sound: 1 },
  { time: '2026-11-28T04:20:00Z', voltage: 2.38, trigger: 1.8, occupancy: 1, sound: 1 },
  { time: '2026-11-28T05:00:00Z', voltage: 2.36, trigger: 1.8, occupancy: 1, sound: 0 },
  { time: '2026-11-28T05:40:00Z', voltage: 2.42, trigger: 1.8, occupancy: 1, sound: 0 },
  { time: '2026-11-28T06:20:00Z', voltage: 2.38, trigger: 1.8, occupancy: 1, sound: 0 },
  { time: '2026-11-28T07:00:00Z', voltage: 2.49, trigger: 1.8, occupancy: 1, sound: 0 },
  { time: '2026-11-28T07:40:00Z', voltage: 0.23, trigger: 1.8, occupancy: 0, sound: 0 },
  { time: '2026-11-28T08:20:00Z', voltage: 0.58, trigger: 1.8, occupancy: 0, sound: 0 },
  { time: '2026-11-28T09:00:00Z', voltage: 0.28, trigger: 1.8, occupancy: 0, sound: 0 }
];
