import { fileURLToPath, URL } from 'node:url';

/*
 * 路径别名。vite.config.ts（dev/打包）和 vitest.config.ts（单测）都要用它，
 * 而 vitest 自带一份 vite 依赖，两边不能互相 import 配置对象（类型会打架，
 * 且 mergeConfig 不接受回调形式的配置）。所以把这份纯字符串映射单独放一个文件，
 * 谁都能引，改一处两处都生效。
 */
export const ALIAS = {
  '@': fileURLToPath(new URL('./src', import.meta.url)),
};
