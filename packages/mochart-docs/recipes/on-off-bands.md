# On/off bands

A series with `renderer: 'span'` draws its on/off values as bands across the
plot, behind the other series.

<script setup>
import * as onOffBands from '../examples/onOffBands'
</script>

<LiveChart :config="onOffBands.config" :data="onOffBands.data" :alt-data="onOffBands.altData" demo="on-off-bands" />

<<< @/examples/onOffBands.ts
