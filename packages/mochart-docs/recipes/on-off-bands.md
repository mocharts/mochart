# On/off bands

A series with [`renderer: 'span'`](/reference/series#series.renderer) shows an
on/off state. Here two span series show occupancy and sound activity behind the
lines for a sensor's signal and trigger level: each fills its own lane of the
plot area wherever its value is not 0.

<script setup>
import * as onOffBands from '../examples/onOffBands'
</script>

<LiveChart :config="onOffBands.config" :data="onOffBands.data" :alt-data="onOffBands.altData" demo="on-off-bands" />

<<< @/examples/onOffBands.ts

## How it works

- A span series reads a number per category from its `property`, as every
  series does. A value of 0 is off and every other value is on. The chart draws
  a span series behind all other series. A span series belongs to no value
  axis, so it needs no [`axis`](/reference/series#series.axis), and its values
  do not change the domain of the value axis.
- On a linear or log category axis, a span series fills from a category whose
  value is not 0 to the next category, so it fills nothing for the last
  category.
  [`categoryCountPadding: 0`](/reference/categoryAxis#categoryAxis.categoryCountPadding)
  puts the first and the last category on the edges of the plot area. At the
  default of 1 they sit half a category slot in from the edges, and a span
  series fills nothing outside them. On an ordinal category axis, a span series
  fills each category whose value is not 0 as far as halfway to the category on
  each side, so it fills the last category too.
- Both span series name the series group `lanes` in
  [`group`](/reference/series#series.group), so they split the plot area into
  lanes, one per series, the first series at the top. Without a group, each
  span series fills the whole height of the plot area, and the two overlap
  where both are on. A span series joins a group only when it names one. The
  two line series do not join `lanes`: a series that is not a span series never
  defaults to a group that a span series names.
- A span series [filtered](/guide/interaction#legend-filtering) out through the
  legend keeps its lane, so its lane stays empty and the other lane keeps its
  height.
- [`valueText`](/reference/series#series.valueText) sets the text the tooltip
  shows in place of a value, here `on` for 1 and `off` for 0. The tooltip shows
  1 for every `property` value of a span series that is not 0, so entries for 1
  and 0 cover all its `property` values.
- One occupancy value in the data is `null`, a missing value. Under the default
  [`missingValueMode`](/reference/series#series.missingValueMode) of `'break'`,
  a span series fills nothing for a missing category, as for a value of 0, and
  the tooltip shows
  [`tooltip.missingValueText`](/reference/tooltip#tooltip.missingValueText),
  here `unavailable`. Set `missingValueMode: 'connect'` when a missing value
  means that the state has not changed: a missing category then takes the state
  of the nearest category before it that has a value. The tooltip still shows
  `tooltip.missingValueText` for that category.
- [`shapeStyle`](/reference/series#series.shapeStyle) styles the fill. A span
  series defaults to a `fillOpacity` of 0.25 (0.4 focused, 0.1 defocused) and a
  `strokeWidth` of 0, so the series in front of it stay readable.
- A span series draws no markers, labels or error bars and cannot be in a
  stack: config validation rejects a `stack`, `rangeProperty`, `markerProperty`,
  `labelProperty`, `errorLowProperty` or `errorHighProperty` on it.
