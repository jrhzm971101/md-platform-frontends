<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { CustomerServiceWidget } from '@md/customer-service-widget/lazy';
import { isLoggedIn } from './lib/session';

const route = useRoute();
const showCustomerService = computed(
  () => !route.path.endsWith('/login') && isLoggedIn.value,
);
</script>

<template>
  <router-view />
  <CustomerServiceWidget
    v-if="showCustomerService"
    platform-name="人事平台"
  />
</template>
