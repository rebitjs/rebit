<script setup lang="ts">
import type { Row } from '../model'

defineProps<{ row: Row & { cls: string } }>()
defineEmits(['select','remove'])
</script>

<template>
  <tr :data-id="row.id" :class="row.cls">
    <td>{{ row.id }}</td>
    <td><button class="label" @click="$emit('select', row)">{{ row.label }}</button></td>
    <td><button class="remove" @click="$emit('remove', row)">×</button></td>
  </tr>
</template>
