import { createRouter, createWebHistory } from 'vue-router';
import { isLoggedIn } from '@/lib/session';
import PersonnelPage from '@/pages/PersonnelPage.vue';

export const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    { path: '/', redirect: '/users' },
    {
      path: '/:section?',
      name: 'personnel',
      component: PersonnelPage,
      meta: { title: '人事与权限' },
    },
  ],
});

router.beforeEach((to) => {
  if (!isLoggedIn.value) {
    const portal = (import.meta.env.VITE_PORTAL_URL ?? '/').replace(/\/+$/, '');
    const redirect = encodeURIComponent(to.fullPath);
    window.location.assign(`${portal || ''}/login?redirect=${redirect}`);
    return false;
  }
  return true;
});

router.afterEach((to) => {
  const title = (to.meta.title as string | undefined) ?? '人事与权限';
  document.title = `${title} · Personnel Console`;
});
