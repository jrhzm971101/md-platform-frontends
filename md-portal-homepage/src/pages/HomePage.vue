<script setup lang="ts">
/*
 * 门户首页：登录后的第一屏。
 *
 * 只做三件事，且都要在一屏内说完：
 *   1. 告诉用户"你是谁、以什么身份进来的、会话还剩多久"；
 *   2. 列出能进的平台（大卡片，一眼看清每个平台是干什么的）；
 *   3. 把没授权的平台也列出来 —— 直接隐藏会让人以为系统少了模块，
 *      然后去问"数据平台怎么不见了"，这比让他看到一张灰卡麻烦得多。
 *
 * 没有表格、没有图表、没有二级菜单。门户是分发页，干活的地方在平台里。
 *
 * 分层说明：业务控制台是「灰紫外壳 + 白内容」，靠侧栏和顶栏的颜色连成外壳。
 * 门户没有侧栏，如果顶栏也用外壳色，整页会灰成一片、白卡浮不起来，
 * 所以这里反过来 —— 顶栏用白色、画布用外壳色。用的是同一套令牌，只是换个用法。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import BrandMark from '@/components/BrandMark.vue';
import PlatformIcon from '@/components/PlatformIcon.vue';
import {
  accentVars,
  deniedPlatforms,
  platformsFor,
  providerLabel,
  roleLabel,
} from '@/lib/platforms';
import { clearSession, currentUser, greeting, sessionRemaining } from '@/lib/session';
import { logout } from '@/api/auth';

const router = useRouter();
const user = currentUser;

const allowed = computed(() => platformsFor(user.value));
const denied = computed(() => deniedPlatforms(user.value));

const displayName = computed(() => user.value?.displayName || user.value?.username || '—');
const initial = computed(() => displayName.value.slice(0, 1).toUpperCase());

/* 会话剩余时间要自己走：页面挂着不动时，那一栏不能一直停在进入时的值。 */
const remaining = ref(sessionRemaining());
let ticker: number | undefined;

onMounted(() => {
  ticker = window.setInterval(() => {
    remaining.value = sessionRemaining();
  }, 30000);
});

onBeforeUnmount(() => {
  if (ticker !== undefined) window.clearInterval(ticker);
});

/*
 * 退出：先把票交给 iam 作废（进黑名单，旧访问票在网关上立刻失效），再清本地。
 * logout() 内部吞掉通知失败 —— "退出"这个动作对用户必须总是成功，
 * 不能因为 iam 抖了一下就把人锁在门户里。
 */
async function signOut(): Promise<void> {
  await logout();
  clearSession();
  router.push({ name: 'login' });
}
</script>

<template>
  <div class="page">
    <header class="top">
      <div class="top__brand">
        <BrandMark :size="30" />
        <span class="top__nm">
          <b>Mindigital</b>
          <em>统一控制台</em>
        </span>
      </div>
      <span class="top__sep" aria-hidden="true"></span>
      <span class="top__ttl">平台入口</span>

      <span class="spacer"></span>

      <span class="chip chip--session">
        <span class="dot dot--ok"></span>
        会话剩余 {{ remaining }}
      </span>
      <span class="chip">{{ roleLabel(user?.role ?? '') }}</span>

      <span class="who">
        <span class="who__av">{{ initial }}</span>
        <span class="who__tx">
          <b>{{ displayName }}</b>
          <em>{{ user?.username }}</em>
        </span>
      </span>

      <button class="btn btn--ghost" type="button" @click="signOut">退出</button>
    </header>

    <main class="body">
      <div class="wrap">
        <section class="hero">
          <div class="hero__main">
            <h1>{{ greeting() }}，{{ displayName }}</h1>
            <p>
              这里是 Mindigital 统一控制台。你当前可以进入
              <b>{{ allowed.length }}</b> 个平台，点击卡片直接跳转，登录态跟随平台共享。
            </p>
          </div>

          <dl class="me">
            <div class="me__row">
              <dt>登录账号</dt>
              <dd class="mono">{{ user?.username ?? '—' }}</dd>
            </div>
            <div class="me__row">
              <dt>全局角色</dt>
              <dd>{{ roleLabel(user?.role ?? '') }}</dd>
            </div>
            <div class="me__row">
              <dt>登录方式</dt>
              <dd>{{ providerLabel(user?.authProvider) }}</dd>
            </div>
            <div class="me__row">
              <dt>会话剩余</dt>
              <dd>{{ remaining }}</dd>
            </div>
          </dl>
        </section>

        <section class="sec">
          <div class="sec__hd">
            <h2>我的平台</h2>
            <span class="sec__ct">{{ allowed.length }} 个平台可用</span>
          </div>

          <div class="pgrid">
            <!--
              跳转用原生 <a href>，不用 router.push，也不用 window.open：
              三个平台是各自独立的 SPA，本质是"离开门户"，不是门户里的一个路由。
              生产形态是同域的路径前缀（/data/、/agent/、/personnel/），
              所以 localStorage 里的 token 目标平台直接就能读到，前端什么都不用传
              （存储键 md.token / md.refresh，两边必须一致，见 lib/session.ts）。
              TODO 跨域会话：真给三个平台配了独立子域，这条就不成立了，
              届时得改成 iam 下发 cookie（.mindigital.internal 域级）或者带 code 换票。
              Agent、Data 和 Personnel 都是同仓库内独立构建的 SPA，门户只负责导航。
            -->
            <a
              v-for="item in allowed"
              :key="item.code"
              class="pcard"
              :style="accentVars(item.accent)"
              :href="item.url"
            >
              <span class="pcard__ico"><PlatformIcon :code="item.code" /></span>
              <span class="pcard__nm">
                {{ item.name }}
                <em>{{ item.en }}</em>
              </span>
              <span class="pcard__ds">{{ item.desc }}</span>
              <span class="pcard__caps">
                <span v-for="cap in item.caps" :key="cap" class="tag-chip">{{ cap }}</span>
              </span>
              <span class="pcard__go">
                进入
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M5 12h13" />
                  <path d="m12.4 5.4 6.6 6.6-6.6 6.6" />
                </svg>
              </span>
            </a>
          </div>
        </section>

        <!-- 未授权的平台照常占位，只是压成灰卡、不给入口 -->
        <section v-if="denied.length" class="sec">
          <div class="sec__hd">
            <h2>暂未授权</h2>
            <span class="sec__ct">需要开通请联系系统管理员</span>
          </div>

          <div class="pgrid">
            <div
              v-for="item in denied"
              :key="item.code"
              class="pcard pcard--off"
              :style="accentVars(item.accent)"
            >
              <span class="pcard__ico"><PlatformIcon :code="item.code" /></span>
              <span class="pcard__nm">
                {{ item.name }}
                <em>{{ item.en }}</em>
              </span>
              <span class="pcard__ds">{{ item.desc }}</span>
              <span class="pcard__go pcard__go--off">未授权 · 无访问权限</span>
            </div>
          </div>
        </section>

        <footer class="ft">
          Mindigital 控制台 · 统一门户 v0.1.0
          <span class="ft__sep" aria-hidden="true"></span>
          已启用 {{ allowed.length }} 个平台 · 统一登录由 md-iam 提供
        </footer>
      </div>
    </main>
  </div>
</template>

<style scoped>
.page {
  display: flex;
  flex-direction: column;
  min-height: 100%;
  background: var(--bg);
}

/* ============ 顶栏 ============ */
.top {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: var(--s3);
  height: var(--top-h);
  padding: 0 var(--s7);
  border-bottom: 1px solid var(--bd);
  background: var(--panel);
}
.top__brand {
  display: flex;
  align-items: center;
  gap: 10px;
}
.top__nm {
  display: flex;
  flex-direction: column;
  line-height: 1.2;
}
.top__nm b {
  font-size: 14px;
  font-weight: 600;
  letter-spacing: -0.01em;
}
.top__nm em {
  color: var(--t3);
  font-style: normal;
  font-size: 11px;
}
/* 顶栏里唯一的分隔线：左边是"品牌"，右边是"我在哪一页" */
.top__sep {
  width: 1px;
  height: 18px;
  background: var(--bd);
}
.top__ttl {
  color: var(--t2);
  font-size: 14px;
  font-weight: 500;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 10px;
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--panel-soft);
  color: var(--t2);
  font-size: 12.5px;
  white-space: nowrap;
}

.who {
  display: flex;
  align-items: center;
  gap: var(--s2);
  margin-left: var(--s1);
}
.who__av {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--pri-soft);
  color: var(--pri-ink);
  font-size: 13px;
  font-weight: 600;
}
.who__tx b {
  display: block;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.2;
}
.who__tx em {
  display: block;
  color: var(--t3);
  font-style: normal;
  font-size: 11.5px;
}

/* ============ 画布 ============ */
.body {
  flex: 1;
  padding: var(--s7) var(--s7) 64px;
}
.wrap {
  max-width: var(--wrap);
  margin: 0 auto;
}

/* ============ 问候区 ============ */
.hero {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 392px);
  gap: var(--s7);
  align-items: center;
  padding: var(--s7);
  border: 1px solid var(--bd);
  border-radius: var(--r-xl);
  background:
    radial-gradient(900px 260px at 0% 0%, #f0efff 0%, rgba(240, 239, 255, 0) 70%),
    var(--panel);
}
.hero__main h1 {
  margin-bottom: var(--s2);
  font-size: 26px;
  font-weight: 600;
  letter-spacing: -0.025em;
}
.hero__main p {
  max-width: 58ch;
  margin: 0;
  color: var(--t2);
  line-height: 1.75;
}
.hero__main b {
  color: var(--pri-ink);
  font-weight: 600;
}

.me {
  margin: 0;
  padding: var(--s4) var(--s5);
  border: 1px solid var(--bd);
  border-radius: var(--r-lg);
  background: var(--panel-soft);
}
.me__row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--s4);
  padding: 7px 0;
}
.me__row + .me__row {
  border-top: 1px solid var(--bd-soft);
}
.me__row dt {
  color: var(--t3);
  font-size: 13px;
  white-space: nowrap;
}
.me__row dd {
  margin: 0;
  color: var(--t1);
  font-size: 13.5px;
  font-weight: 500;
  text-align: right;
}

/* ============ 平台区 ============ */
.sec {
  margin-top: var(--s7);
}
.sec__hd {
  display: flex;
  align-items: baseline;
  gap: var(--s3);
  margin-bottom: var(--s4);
}
.sec__hd h2 {
  margin: 0;
  font-size: 16px;
}
.sec__ct {
  color: var(--t3);
  font-size: 12.5px;
}

.pgrid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--s4);
}

/*
 * 平台卡：整卡可点。
 * 悬停只做三件事 —— 描边换成该平台的强调色、轻微上浮、箭头右移。
 * 卡片底不填色：三张彩底卡片会把这页变成一个调色盘，强调色只放在图标块和"进入"上。
 */
.pcard {
  display: flex;
  flex-direction: column;
  padding: var(--s5);
  border: 1px solid var(--bd);
  border-radius: var(--r-lg);
  background: var(--panel);
  color: var(--t1);
  transition:
    border-color var(--dur) var(--ease),
    box-shadow var(--dur) var(--ease),
    transform var(--dur) var(--ease);
}
.pcard:hover {
  border-color: var(--acc-line);
  box-shadow: var(--sh-card-hover);
  transform: translateY(-2px);
  color: var(--t1);
}
.pcard:active {
  transform: translateY(0);
}

.pcard__ico {
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  margin-bottom: var(--s4);
  border: 1px solid var(--acc-line);
  border-radius: var(--r-md);
  background: var(--acc-bg);
  color: var(--acc);
}
.pcard__nm {
  display: block;
  font-size: 16px;
  font-weight: 600;
  letter-spacing: -0.01em;
}
.pcard__nm em {
  margin-left: 6px;
  color: var(--t3);
  font-style: normal;
  font-size: 12px;
  font-weight: 400;
  letter-spacing: 0.01em;
}
.pcard__ds {
  display: block;
  margin-top: 6px;
  color: var(--t2);
  font-size: 13px;
  line-height: 1.65;
}
.pcard__caps {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: var(--s4);
}
.pcard__go {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: var(--s5);
  padding-top: var(--s3);
  border-top: 1px solid var(--bd-soft);
  color: var(--acc);
  font-size: 13px;
  font-weight: 600;
}
.pcard__go svg {
  transition: transform var(--dur) var(--ease);
}
.pcard:hover .pcard__go svg {
  transform: translateX(3px);
}

/* 灰卡：保留信息（叫什么、干什么），去掉入口与强调色 */
.pcard--off {
  border-style: dashed;
  background: var(--panel-soft);
}
.pcard--off .pcard__ico {
  border-color: var(--bd);
  background: var(--panel);
  color: var(--t3);
}
.pcard--off .pcard__nm,
.pcard--off .pcard__ds {
  color: var(--t3);
}
.pcard--off .pcard__go {
  color: var(--t3);
  font-weight: 500;
}

.ft {
  display: flex;
  align-items: center;
  gap: var(--s3);
  margin-top: var(--s8);
  padding-top: var(--s5);
  border-top: 1px solid var(--bd);
  color: var(--t3);
  font-size: 12px;
}
.ft__sep {
  width: 1px;
  height: 12px;
  background: var(--bd);
}

/* ============ 断点：1200 降两列、900 降一列 ============ */
@media (max-width: 1200px) {
  .pgrid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 1080px) {
  .top__ttl,
  .top__sep {
    display: none;
  }
}
@media (max-width: 900px) {
  .hero {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--s5);
    padding: var(--s5);
  }
  .pcard {
    padding: var(--s4);
  }
  .top {
    padding: 0 var(--s4);
  }
  .body {
    padding: var(--s5) var(--s4) 48px;
  }
}
@media (max-width: 760px) {
  .pgrid {
    grid-template-columns: minmax(0, 1fr);
  }
  .chip--session,
  .who__tx {
    display: none;
  }
}
</style>
