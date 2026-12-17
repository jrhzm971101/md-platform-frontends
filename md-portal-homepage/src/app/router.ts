import { createRouter, createWebHistory } from 'vue-router';
import { isLoggedIn, sessionNeedsRenewal } from '@/lib/session';
import { ensureFreshSession } from '@/api/auth';
import LoginPage from '@/pages/LoginPage.vue';
import HomePage from '@/pages/HomePage.vue';

export const router = createRouter({
  // base 取 Vite 的 BASE_URL：门户默认在根路径，但留出"挂到别的前缀"的可能
  // （打包进一包多站、或本地同时起多个站点做验证时用得上）。
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    { path: '/', name: 'home', component: HomePage, meta: { title: '平台入口' } },
    { path: '/login', name: 'login', component: LoginPage, meta: { title: '登录' } },
    {
      path: '/study',
      name: 'study',
      component: () => import('@/pages/StudyPage.vue'),
      meta: { title: '学习平台' },
    },
    // 兜底：未知路径回门户首页，不回登录页 —— 已登录用户敲错地址时
    // 被踢回登录页会让人以为"掉线了"。
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
});

router.beforeEach(async (to) => {
  if (to.name === 'login' && isLoggedIn.value) return { name: 'home' };
  if (to.name !== 'login' && !isLoggedIn.value) {
    return { name: 'login', query: to.fullPath === '/' ? {} : { redirect: to.fullPath } };
  }
  // 票快到期就先换一张再放行。门户首页自己不发请求，只靠 401 兜底的话，
  // 用户会一直看到顶栏写着「已过期」，却什么都不会发生。
  if (isLoggedIn.value && sessionNeedsRenewal()) {
    await ensureFreshSession();
    // 刷新票也废了的时候换票会清掉会话，这时候要老实回登录页。
    if (!isLoggedIn.value) return { name: 'login' };
  }
  return true;
});

router.afterEach((to) => {
  const title = (to.meta.title as string | undefined) ?? '';
  document.title = title ? `${title} · Mindigital 控制台` : 'Mindigital 控制台';
});
