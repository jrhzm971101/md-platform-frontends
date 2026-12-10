<script setup lang="ts">
/*
 * 门户登录页。
 *
 * 版式是「左品牌 / 右表单」的两栏卡片 —— 云厂商门户的通用做法：
 * 左边负责说清"这是谁的入口、进去之后有什么"，右边只干一件事：把账号密码收进来。
 *
 * 登录流程刻意平铺在 submit() 里，而不是封一个 signIn() 丢到 api 层：
 *   登录 → 落会话 → 补拉 me → 跳首页
 * 每一步都可能失败，平铺开才能一眼看出卡在哪一步（这条约束贯穿整个项目）。
 *
 * 为什么先落会话再拉 me：token 到手就算登录成功了，me 只是补 displayName 这类展示字段。
 * 反过来写会多一个"登录成功但拿不到用户信息"的中间态。
 */
import { ref } from 'vue';
import { useRoute } from 'vue-router';
import BrandMark from '@/components/BrandMark.vue';
import { fetchMe, login } from '@/api/auth';
import { ApiError } from '@/api/http';
import { DEMO_ACCOUNTS } from '@/api/mock/dataset';
import { USE_MOCK } from '@/api/mock/runtime';
import { roleLabel } from '@/lib/platforms';
import { clearSession, setSession, setUser } from '@/lib/session';
import type { PortalUser } from '@/api/types';

const route = useRoute();

const username = ref('');
const password = ref('');
const error = ref('');
const loading = ref(false);

/** 左侧品牌面板的三条卖点。写在这里而不是模板里，方便以后挪到 i18n。 */
const POINTS = [
  { title: '统一账号', desc: '一次登录，三个平台共用同一份会话' },
  { title: '按权限进入', desc: '只放行你有权限的平台，未授权的也会如实标出' },
  { title: '本地化部署', desc: '数据不出内网，不依赖任何外部服务' },
];

/** 演示账号点一下就填进去，省得对着 README 手敲。只在 mock 模式下出现。 */
function fillDemo(index: number): void {
  const account = DEMO_ACCOUNTS[index];
  if (!account) return;
  username.value = account.username;
  password.value = account.password;
  error.value = '';
}

/** 只接受站内路径，挡掉 ?redirect=https://evil.example 这种开放重定向。 */
function redirectTarget(): string {
  const raw = route.query.redirect;
  const path = typeof raw === 'string' ? raw : '';
  if (!path.startsWith('/') || path.startsWith('//')) return '/';
  return path;
}

async function submit(): Promise<void> {
  if (loading.value) return;
  error.value = '';
  if (!username.value.trim() || !password.value) {
    error.value = '请输入账号和密码';
    return;
  }

  loading.value = true;
  try {
    const resp = await login(username.value.trim(), password.value);

    // 登录响应里没有 displayName，先按它有的字段落一份快照，顶栏才不会空着。
    const basic: PortalUser = {
      userId: resp.userId,
      username: resp.username,
      role: resp.role,
      platforms: resp.platforms ?? [],
    };
    // 访问票和刷新票一起落：访问票 30 分钟就没了，靠刷新票静默续期。
    setSession(resp.token, resp.refreshToken, basic);

    try {
      setUser(await fetchMe(resp.username));
    } catch (profileError) {
      // token 无效（过期 / 被吊销）就老老实实退回去重新登录。
      if (profileError instanceof ApiError && profileError.status === 401) {
        clearSession();
        error.value = '登录状态无效，请重新登录';
        return;
      }
      // 其余情况（iam 抖动、网络闪断）不把人挡在门外：
      // 用登录响应那份快照进门户，少的只是姓名/登录方式两项展示。
      console.warn('[portal] 获取用户信息失败，先用登录响应中的基础信息进入门户', profileError);
    }

    // redirect 可能是 /agent、/data、/personnel 下的另一个 SPA，必须整页跳转。
    window.location.replace(redirectTarget());
  } catch (err) {
    error.value = err instanceof Error && err.message ? err.message : '登录失败，请稍后重试';
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div class="page">
    <div class="shell">
      <!-- 品牌面板：深紫渐变，只放"是什么、有什么"，不放任何操作 -->
      <section class="brand">
        <div class="brand__top">
          <BrandMark :size="40" tone="inverse" />
          <span class="brand__nm">
            <b>Mindigital</b>
            <em>统一控制台</em>
          </span>
        </div>

        <div class="brand__mid">
          <h1>一个入口<br />进入全部平台</h1>
          <p class="brand__ld">统一账号登录，按权限进入数据平台、Agent 平台与行政管理平台。</p>

          <ul class="pts">
            <li v-for="point in POINTS" :key="point.title">
              <span class="pts__ic" aria-hidden="true">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
                  <path d="m5 12.5 4.5 4.5L19 7" />
                </svg>
              </span>
              <span class="pts__tx">
                <b>{{ point.title }}</b>
                <em>{{ point.desc }}</em>
              </span>
            </li>
          </ul>
        </div>

        <p class="brand__ft">本地化部署 · 数据不出内网</p>
      </section>

      <!-- 表单面板：只有一个表单，没有任何跳转链接（这里没有"注册""找回密码"） -->
      <section class="form">
        <form class="form__in" @submit.prevent="submit">
          <header class="form__hd">
            <h2>登录控制台</h2>
            <p class="hint">使用统一账号登录，登录后仅展示你有权限进入的平台。</p>
          </header>

          <p v-if="error" class="notice" role="alert">{{ error }}</p>

          <label class="field">
            <span class="field__label">账号</span>
            <input
              v-model="username"
              class="input"
              type="text"
              name="username"
              autocomplete="username"
              placeholder="登录名，例如 tanghu"
              :disabled="loading"
            />
          </label>

          <label class="field">
            <span class="field__label">密码</span>
            <input
              v-model="password"
              class="input"
              type="password"
              name="password"
              autocomplete="current-password"
              placeholder="登录密码"
              :disabled="loading"
            />
          </label>

          <div class="form__act">
            <button class="btn btn--primary btn--lg btn--block" type="submit" :disabled="loading">
              {{ loading ? '登录中…' : '登 录' }}
            </button>
          </div>

          <p class="form__ft hint">遇到登录问题请联系系统管理员重置密码。</p>

          <!-- 演示账号只在 mock 模式下出现；接了真实 iam 之后这段自动消失 -->
          <div v-if="USE_MOCK" class="demo">
            <div class="demo__hd">
              演示账号
              <span>本地 mock，点一行自动填入</span>
            </div>
            <button
              v-for="(item, index) in DEMO_ACCOUNTS"
              :key="item.username"
              class="demo__row"
              type="button"
              :disabled="loading"
              @click="fillDemo(index)"
            >
              <span class="demo__u">{{ item.username }}</span>
              <span class="demo__p mono">{{ item.password }}</span>
              <span class="tag-chip">{{ roleLabel(item.role) }}</span>
            </button>
          </div>
        </form>
      </section>
    </div>
  </div>
</template>

<style scoped>
/* 画布用外壳色，卡片是白的 —— 与业务控制台同一套分层方式（白浮在灰上）。 */
.page {
  display: grid;
  place-items: center;
  min-height: 100%;
  padding: var(--s7) var(--s5);
  background:
    radial-gradient(1100px 520px at 10% -12%, #ebeaff 0%, rgba(235, 234, 255, 0) 62%),
    var(--bg);
}

/*
 * 整站唯一的"重"阴影用在这里。业务控制台里卡片一律 1px 描边、不给阴影（浮层才有），
 * 但登录页是入口，只有一屏内容，给一个柔和的大阴影才能把这张卡从画布上"托"起来。
 */
.shell {
  display: grid;
  grid-template-columns: minmax(0, 520px) minmax(0, 452px);
  width: 100%;
  max-width: 972px;
  overflow: hidden;
  border: 1px solid var(--bd);
  border-radius: var(--r-xl);
  background: var(--panel);
  box-shadow:
    0 28px 64px -36px rgba(11, 11, 15, 0.36),
    0 2px 8px -2px rgba(11, 11, 15, 0.06);
}

/* ============ 左：品牌面板 ============ */
.brand {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: var(--s6);
  padding: 40px 40px 32px;
  overflow: hidden;
  color: #fff;
  background: linear-gradient(158deg, #3f3fd6 0%, var(--pri) 46%, #7a5cf2 100%);
}

/* 右上角一层极淡的高光：大面积纯色在宽屏上会显得平，加一点点光就够了 */
.brand::after {
  content: '';
  position: absolute;
  top: -160px;
  right: -140px;
  width: 420px;
  height: 420px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(255, 255, 255, 0.3) 0%, rgba(255, 255, 255, 0) 70%);
  pointer-events: none;
}
.brand > * {
  position: relative;
  z-index: 1;
}

.brand__top {
  display: flex;
  align-items: center;
  gap: var(--s3);
}
.brand__nm {
  display: flex;
  flex-direction: column;
  line-height: 1.25;
}
.brand__nm b {
  font-size: 16px;
  font-weight: 600;
  letter-spacing: -0.01em;
}
.brand__nm em {
  font-style: normal;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.72);
}

.brand__mid {
  margin-top: auto;
}
.brand__mid h1 {
  margin: 0 0 var(--s4);
  font-size: 30px;
  font-weight: 600;
  line-height: 1.32;
  letter-spacing: -0.03em;
}
.brand__ld {
  max-width: 34ch;
  margin: 0;
  color: rgba(255, 255, 255, 0.8);
  font-size: 14px;
  line-height: 1.7;
}

.pts {
  display: grid;
  gap: var(--s3);
  margin: var(--s6) 0 0;
  padding: 0;
  list-style: none;
}
.pts li {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}
.pts__ic {
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  width: 22px;
  height: 22px;
  margin-top: 1px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.18);
  color: #fff;
}
.pts__tx b {
  display: block;
  font-size: 13.5px;
  font-weight: 600;
}
.pts__tx em {
  display: block;
  color: rgba(255, 255, 255, 0.72);
  font-style: normal;
  font-size: 12.5px;
  line-height: 1.55;
}

.brand__ft {
  /* 不给自己 auto 上边距：撑开空间由 .brand__mid 的 auto 负责，
     两个 auto 同时存在会把空白对半分，中间那块就浮不到想要的位置。 */
  margin: 0;
  padding-top: var(--s6);
  color: rgba(255, 255, 255, 0.62);
  font-size: 12px;
  letter-spacing: 0.02em;
}

/* ============ 右：表单面板 ============ */
.form {
  display: grid;
  place-items: center;
  padding: 40px;
  background: var(--panel);
}
.form__in {
  width: 100%;
  max-width: 344px;
}
.form__hd {
  margin-bottom: var(--s5);
}
.form__hd h2 {
  margin-bottom: 6px;
  font-size: 20px;
  letter-spacing: -0.02em;
}
.form__hd .hint {
  margin: 0;
}

/* 字段之间的间距由 controls.css 的 .field + .field 负责，这里不重复给。 */
.form .notice {
  margin-bottom: var(--s4);
}
.form__act {
  margin-top: var(--s5);
}
.form__ft {
  margin: var(--s4) 0 0;
  text-align: center;
}

/* ============ 演示账号 ============ */
.demo {
  margin-top: var(--s5);
  padding-top: var(--s4);
  border-top: 1px dashed var(--bd);
}
.demo__hd {
  display: flex;
  align-items: baseline;
  gap: var(--s2);
  margin-bottom: var(--s2);
  color: var(--t2);
  font-size: 12.5px;
  font-weight: 600;
}
.demo__hd span {
  color: var(--t3);
  font-weight: 400;
}
.demo__row {
  display: flex;
  align-items: center;
  gap: var(--s2);
  width: 100%;
  padding: 6px 8px;
  border: 1px solid transparent;
  border-radius: var(--r-sm);
  background: none;
  color: var(--t1);
  font-family: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
  transition:
    background-color var(--dur) var(--ease),
    border-color var(--dur) var(--ease);
}
.demo__row:hover:not(:disabled) {
  border-color: var(--bd);
  background: var(--panel-soft);
}
.demo__row:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}
.demo__u {
  font-weight: 600;
}
.demo__p {
  color: var(--t3);
}
.demo__row .tag-chip {
  margin-left: auto;
  background: var(--panel);
}

/* ============ 窄屏：品牌面板压扁、卖点收起 ============ */
@media (max-width: 880px) {
  .shell {
    grid-template-columns: minmax(0, 1fr);
    max-width: 460px;
  }
  .brand {
    gap: var(--s5);
    padding: var(--s6);
  }
  .brand__mid h1 {
    font-size: 22px;
  }
  .pts,
  .brand__ft {
    display: none;
  }
  .form {
    padding: var(--s6);
  }
}
</style>
