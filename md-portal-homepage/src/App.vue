<script setup lang="ts">
/* 门户只有两个页面，外壳（顶栏）由 HomePage 自己渲染：
   登录页不该有顶栏。所以这里只是路由出口，不放任何布局。 */
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { CustomerServiceWidget } from '@md/customer-service-widget/lazy';
import { isLoggedIn } from '@/lib/session';

const route = useRoute();
const showCustomerService = computed(
  () => route.path !== '/login' && isLoggedIn.value,
);
</script>

<template>
  <router-view />
  <CustomerServiceWidget
    v-if="showCustomerService"
    platform-name="统一门户"
  />
</template>
