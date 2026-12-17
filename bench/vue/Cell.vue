<script setup lang="ts">
import type { Ref } from 'vue'
const props = defineProps<{ cell: Readonly<Ref<number>> }>()
</script>

<template><span>{{ props.cell.value }}</span></template>
