import { createApp } from 'vue';
import './styles/tokens.css';
import './styles/controls.css';
import './styles/rbac.css';
import './styles/index.css';
import App from './App.vue';
import { router } from './app/router';

const app = createApp(App).use(router);
router.isReady().then(() => app.mount('#app'));
