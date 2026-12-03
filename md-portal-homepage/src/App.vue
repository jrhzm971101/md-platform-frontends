<script setup lang="ts">
/* 门户只有两个页面，外壳（顶栏）由 HomePage 自己渲染：
   登录页不该有顶栏。所以这里只是路由出口，不放任何布局。 */
</script>

<template>
  <router-view />
</template>
