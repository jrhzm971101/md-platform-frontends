import { createApp } from 'vue';

// 顺序要求：设计令牌 → 控件层 → 全局样式。
// 控件层要在令牌之后（它引用 var(--pri) 等），全局样式放最后以便压住控件。
import './styles/tokens.css';
import './styles/controls.css';
import './styles/index.css';

import App from './App.vue';
import { router } from './app/router';

const app = createApp(App).use(router);

// 等首次路由解析完成再挂载，避免懒加载/守卫跳转时首帧闪一下登录页。
// 注意顺序：isReady() 必须在 app.use(router) 之后调用。
router.isReady().then(() => app.mount('#app'));
