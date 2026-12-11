<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { CustomerServiceWidget } from '@md/customer-service-widget/lazy';
import AppShell from './app/AppShell.vue';
import { authHeaders } from './lib/apiClient';
import { AUTH_DISABLED } from './lib/session';

const route = useRoute();
const showCustomerService = computed(
  () =>
    !route.path.endsWith('/login')
    && (AUTH_DISABLED || Boolean(authHeaders().Authorization)),
);
</script>

<template>
  <AppShell />
  <CustomerServiceWidget
    v-if="showCustomerService"
    platform-name="数据平台"
  />
</template>
