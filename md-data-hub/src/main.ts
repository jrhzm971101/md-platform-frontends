import { createApp } from 'vue';
import { createPinia } from 'pinia';
import { VueQueryPlugin } from '@tanstack/vue-query';
import ElementPlus from 'element-plus';
import zhCn from 'element-plus/es/locale/lang/zh-cn';

// 顺序要求：Element Plus 基础样式 → 设计令牌 → 主题覆盖 → 全局样式。
// 主题覆盖必须在令牌之后（它引用 var(--pri) 等），全局样式放最后以便压住组件库。
import 'element-plus/dist/index.css';
import './styles/tokens.css';
import './styles/element.css';
import './styles/index.css';

import App from './App.vue';
import { router } from './app/router';

const app = createApp(App)
  .use(createPinia())
  .use(router)
  .use(VueQueryPlugin, {
    queryClientConfig: {
      defaultOptions: {
        queries: {
          // 监控数据的刷新节奏跟评估周期走：最密的规则是 15 分钟评估一次，
          // 前端比它更快地轮询没有意义，只会让数字在用户眼前跳。
          staleTime: 30_000,
          refetchOnWindowFocus: true,
          retry: 1,
        },
      },
    },
  })
  .use(ElementPlus, { locale: zhCn });

// 等首次路由解析完成再挂载，避免懒加载路由首帧出现「标题对但内容空」。
//
// 注意顺序：router.isReady() 必须在 app.use(router) 之后调用。
// 首次导航是由 router 安装到 app 时触发的，安装之前 isReady() 会一直悬空，
// 页面就永远是白屏且控制台没有任何报错。
router.isReady().then(() => app.mount('#app'));
