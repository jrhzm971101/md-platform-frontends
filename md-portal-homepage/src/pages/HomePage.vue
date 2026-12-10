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
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import BrandMark from '@/components/BrandMark.vue';
import PlatformIcon from '@/components/PlatformIcon.vue';
import {
  accentVars,
  deniedPlatforms,
  PLATFORMS,
  platformsFor,
} from '@/lib/platforms';
import { clearSession, currentUser, greeting } from '@/lib/session';
import { logout } from '@/api/auth';

const router = useRouter();
const user = currentUser;

const allowed = computed(() => platformsFor(user.value));
const denied = computed(() => deniedPlatforms(user.value));

const displayName = computed(() => user.value?.displayName || user.value?.username || '—');
const initial = computed(() => displayName.value.slice(0, 1).toUpperCase());

const assetBase = `${import.meta.env.BASE_URL}platform-slides/`;
const slides = [
  {
    key: 'portal',
    label: '统一门户能力介绍',
    image: `${assetBase}portal-overview.svg`,
    alt: '统一门户连接数据、智能体与组织管理能力',
  },
  ...PLATFORMS.map((item) => ({
    key: item.code,
    label: `${item.name}能力介绍`,
    image: `${assetBase}${item.code}-capabilities.svg`,
    alt: item.desc,
  })),
];

const activeSlide = ref(0);
const hovering = ref(false);
const focusWithin = ref(false);
const userPaused = ref(false);
const reducedMotion = ref(false);
const autoPaused = computed(
  () => hovering.value || focusWithin.value || userPaused.value || reducedMotion.value,
);
let carouselTimer: number | undefined;
let motionQuery: MediaQueryList | null = null;

function syncCarouselTimer(): void {
  if (carouselTimer !== undefined) window.clearInterval(carouselTimer);
  carouselTimer = undefined;
  if (autoPaused.value || slides.length < 2) return;
  carouselTimer = window.setInterval(() => {
    activeSlide.value = (activeSlide.value + 1) % slides.length;
  }, 6000);
}

function goToSlide(index: number): void {
  activeSlide.value = (index + slides.length) % slides.length;
  syncCarouselTimer();
}

function togglePlayback(): void {
  userPaused.value = !userPaused.value;
}

function updateMotionPreference(event?: MediaQueryListEvent): void {
  reducedMotion.value = event?.matches ?? motionQuery?.matches ?? false;
}

function onCarouselFocusOut(event: FocusEvent): void {
  const current = event.currentTarget;
  const next = event.relatedTarget;
  if (!(current instanceof HTMLElement) || !(next instanceof Node) || !current.contains(next)) {
    focusWithin.value = false;
  }
}

watch(autoPaused, syncCarouselTimer);

onMounted(() => {
  motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  updateMotionPreference();
  motionQuery.addEventListener('change', updateMotionPreference);
  syncCarouselTimer();
});

onBeforeUnmount(() => {
  if (carouselTimer !== undefined) window.clearInterval(carouselTimer);
  motionQuery?.removeEventListener('change', updateMotionPreference);
});

/*
 * 退出：先把票交给 iam 作废（进黑名单，旧访问票在网关上立刻失效），再清本地。
 * logout() 内部吞掉通知失败 —— "退出"这个动作对用户必须总是成功，
 * 不能因为 iam 抖了一下就把人锁在门户里。
 */
async function signOut(): Promise<void> {
  const revoke = logout();
  clearSession();
  await router.replace({ name: 'login' });
  await revoke;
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

      <span class="who">
        <span class="who__av">{{ initial }}</span>
        <span class="who__tx">
          <b>{{ displayName }}</b>
        </span>
      </span>

      <button class="btn btn--ghost" type="button" @click="signOut">退出</button>
    </header>

    <main class="body">
      <div class="wrap">
        <section class="hero">
          <div class="hero__main">
            <span class="hero__eyebrow">统一工作台</span>
            <h1>{{ greeting() }}，{{ displayName }}</h1>
            <p>选择所需平台，继续今天的工作。</p>
          </div>

          <div
            class="hero__carousel"
            role="region"
            aria-roledescription="轮播"
            aria-label="门户及平台能力介绍"
            @mouseenter="hovering = true"
            @mouseleave="hovering = false"
            @focusin="focusWithin = true"
            @focusout="onCarouselFocusOut"
          >
            <div class="hero__viewport">
              <div
                class="hero__track"
                :style="{ transform: `translateX(-${activeSlide * 100}%)` }"
              >
                <figure
                  v-for="(slide, index) in slides"
                  :key="slide.key"
                  class="hero__slide"
                  role="group"
                  aria-roledescription="幻灯片"
                  :aria-label="slide.label"
                  :aria-hidden="activeSlide !== index"
                >
                  <img :src="slide.image" :alt="slide.alt" draggable="false" />
                  <figcaption class="sr-only">{{ slide.label }}</figcaption>
                </figure>
              </div>
            </div>

            <button
              class="hero__arrow hero__arrow--prev"
              type="button"
              aria-label="上一张能力介绍"
              title="上一张"
              @click="goToSlide(activeSlide - 1)"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="m15 18-6-6 6-6" />
              </svg>
            </button>
            <button
              class="hero__arrow hero__arrow--next"
              type="button"
              aria-label="下一张能力介绍"
              title="下一张"
              @click="goToSlide(activeSlide + 1)"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="m9 18 6-6-6-6" />
              </svg>
            </button>

            <div class="hero__controls">
              <div class="hero__dots" aria-label="选择能力介绍">
                <button
                  v-for="(slide, index) in slides"
                  :key="slide.key"
                  type="button"
                  class="hero__dot"
                  :class="{ on: activeSlide === index }"
                  :aria-label="slide.label"
                  :aria-current="activeSlide === index ? 'true' : undefined"
                  @click="goToSlide(index)"
                />
              </div>
              <button
                v-if="!reducedMotion"
                class="hero__play"
                type="button"
                :aria-label="userPaused ? '继续自动轮播' : '暂停自动轮播'"
                :title="userPaused ? '继续轮播' : '暂停轮播'"
                @click="togglePlayback"
              >
                <svg v-if="userPaused" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M8 5v14l11-7L8 5Z" />
                </svg>
                <svg v-else viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <rect x="7" y="5" width="3.5" height="14" rx="1" />
                  <rect x="13.5" y="5" width="3.5" height="14" rx="1" />
                </svg>
              </button>
            </div>
          </div>
        </section>

        <section id="platforms" class="sec">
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
              <span class="pcard__nm">{{ item.name }}</span>
              <span class="pcard__ds">{{ item.desc }}</span>
              <span class="pcard__go">
                进入平台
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
              <span class="pcard__nm">{{ item.name }}</span>
              <span class="pcard__ds">{{ item.desc }}</span>
              <span class="pcard__go pcard__go--off">暂未开通</span>
            </div>
          </div>
        </section>

        <footer class="ft">© 2026 Mindigital</footer>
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
  grid-template-columns: minmax(0, 1fr) minmax(380px, 560px);
  gap: var(--s6);
  align-items: center;
  min-height: 300px;
  padding: 42px var(--s7);
  border: 1px solid var(--bd);
  border-radius: var(--r-xl);
  background:
    radial-gradient(760px 300px at 0% 0%, #ebe9ff 0%, rgba(235, 233, 255, 0) 72%),
    radial-gradient(620px 260px at 100% 100%, #eaf3ff 0%, rgba(234, 243, 255, 0) 70%),
    var(--panel);
}
.hero__main {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  min-width: 0;
}
.hero__eyebrow {
  display: inline-flex;
  align-items: center;
  min-height: 24px;
  padding: 0 9px;
  border-radius: 999px;
  background: var(--pri-soft);
  color: var(--pri-ink);
  font-size: 12px;
  font-weight: 600;
}
.hero__main h1 {
  margin: var(--s4) 0 var(--s2);
  font-size: clamp(26px, 3vw, 34px);
  font-weight: 650;
  letter-spacing: -0.035em;
  line-height: 1.25;
}
.hero__main p {
  max-width: 44ch;
  margin: 0;
  color: var(--t2);
  font-size: 15px;
  line-height: 1.75;
}

.hero__carousel {
  position: relative;
  overflow: hidden;
  border: 1px solid rgba(82, 82, 255, 0.12);
  border-radius: var(--r-lg);
  background: #f5f6ff;
  box-shadow: 0 18px 44px -30px rgba(31, 31, 92, 0.38);
}
.hero__viewport {
  overflow: hidden;
  aspect-ratio: 800 / 460;
}
.hero__track {
  display: flex;
  height: 100%;
  transition: transform 0.62s cubic-bezier(0.32, 0.72, 0, 1);
  will-change: transform;
}
.hero__slide {
  flex: 0 0 100%;
  min-width: 0;
  height: 100%;
  margin: 0;
}
.hero__slide img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  user-select: none;
}
.hero__arrow {
  position: absolute;
  z-index: 2;
  top: 50%;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 1px solid rgba(255, 255, 255, 0.78);
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.84);
  color: var(--t2);
  box-shadow: 0 4px 14px rgba(31, 31, 92, 0.12);
  cursor: pointer;
  opacity: 0;
  transform: translateY(-50%);
  transition: opacity var(--dur) var(--ease), background-color var(--dur) var(--ease);
}
.hero__carousel:hover .hero__arrow,
.hero__carousel:focus-within .hero__arrow {
  opacity: 1;
}
.hero__arrow:hover {
  background: #fff;
  color: var(--pri);
}
.hero__arrow:focus-visible,
.hero__dot:focus-visible,
.hero__play:focus-visible {
  outline: 2px solid var(--pri);
  outline-offset: 2px;
}
.hero__arrow svg {
  width: 17px;
  height: 17px;
}
.hero__arrow--prev {
  left: 10px;
}
.hero__arrow--next {
  right: 10px;
}
.hero__controls {
  position: absolute;
  z-index: 2;
  right: 12px;
  bottom: 10px;
  left: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--s3);
}
.hero__dots {
  display: flex;
  align-items: center;
  gap: 3px;
  padding: 5px 7px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.78);
  backdrop-filter: blur(8px);
}
.hero__dot {
  position: relative;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}
.hero__dot::after {
  content: '';
  position: absolute;
  top: 50%;
  left: 50%;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: #9797ab;
  transform: translate(-50%, -50%);
  transition: width var(--dur) var(--ease), background-color var(--dur) var(--ease);
}
.hero__dot.on::after {
  width: 18px;
  background: var(--pri);
}
.hero__play {
  position: absolute;
  right: 0;
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.78);
  color: var(--t2);
  cursor: pointer;
  backdrop-filter: blur(8px);
}
.hero__play svg {
  width: 13px;
  height: 13px;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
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
.pcard__ds {
  display: block;
  margin-top: 6px;
  color: var(--t2);
  font-size: 13px;
  line-height: 1.65;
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
  margin-top: var(--s8);
  padding-top: var(--s5);
  border-top: 1px solid var(--bd);
  color: var(--t3);
  font-size: 12px;
  text-align: center;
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
@media (max-width: 1080px) {
  .hero {
    grid-template-columns: minmax(0, 1fr);
    min-height: 0;
    gap: var(--s3);
    padding: var(--s5);
  }
  .hero__carousel {
    width: 100%;
    max-width: 680px;
    margin-top: var(--s2);
    margin-right: auto;
    margin-left: auto;
  }
  .hero__arrow {
    opacity: 1;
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
  .who__tx {
    display: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .hero__track {
    transition: none;
  }
}
</style>
