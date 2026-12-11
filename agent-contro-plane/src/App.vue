<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import { CustomerServiceWidget } from '@md/customer-service-widget/lazy';
import AppShell from './app/AppShell.vue';
import { AUTH_DISABLED, readToken } from './lib/auth';

const route = useRoute();
const showCustomerService = computed(
  () =>
    !route.path.endsWith('/login')
    && (AUTH_DISABLED || Boolean(readToken())),
);
</script>

<template>
  <el-config-provider :locale="zhCn">
    <AppShell />
    <CustomerServiceWidget
      v-if="showCustomerService"
      platform-name="Agent 平台"
    />
  </el-config-provider>
</template>
