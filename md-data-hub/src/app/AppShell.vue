<script setup lang="ts">
/*
 * 控制台外壳：顶栏 + 左侧导航 + 内容区。
 *
 * 视觉规则（对齐火山方舟控制台）：
 *   - 顶栏与侧栏共用 --bg（#F6F6FC）连成一块「外壳」，内容区是 --panel（白）。
 *     分区不靠投影、也不靠分隔线，靠「灰紫外壳包住白内容」自然形成边界。
 *   - 唯一刻意的分隔是侧栏与内容之间那条 1px 描边：两侧都是浅色时，
 *     只靠色差在低质量显示器上会糊成一片。
 *   - 内容区只放 <router-view />，页面自己负责标题与操作按钮；
 *     顶栏标题由路由驱动，这样深链直接进来时顶栏也是对的。
 *
 * 与 agent-contro-plane 的外壳差异只有三处：顶栏底色、可折叠分组、右下悬浮工具条。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  Bell,
  Box,
  ChatLineSquare,
  Connection,
  Cpu,
  DataAnalysis,
  Document,
  Files,
  Grid,
  Histogram,
  HomeFilled,
  Key,
  List,
  Menu,
  Monitor,
  Odometer,
  PieChart,
  Promotion,
  Search,
  Setting,
  Tickets,
  Top,
  TrendCharts,
  User,
  UserFilled,
} from '@element-plus/icons-vue';
import CommandPalette from './CommandPalette.vue';
import RouteBoundary from './RouteBoundary.vue';
import { navGroups, titleForPath } from './nav';
import { usePerms } from './usePerms';
import { PROJECTS, scope, setProject } from '@/lib/projectScope';
import { currentLogin, roleLabel } from '@/lib/session';

const route = useRoute();
const router = useRouter();
const paletteOpen = ref(false);
const navOpen = ref(false);
const navButtonRef = ref<HTMLButtonElement | null>(null);
const navPanelRef = ref<HTMLElement | null>(null);
const PORTAL_URL = (import.meta.env.VITE_PORTAL_URL ?? '/').trim() || '/';

const { accounts, currentAccount, can } = usePerms();

/** 折叠的分组；默认全展开，与方舟侧栏一致（方舟默认展开当前项所在分组）。 */
const collapsed = ref<Record<string, boolean>>({});

const iconMap = {
  indicators: List,
  monitor: Monitor,
  alerts: Bell,
  rules: Tickets,
  rpt_quick: Promotion,
  rpt_schedule: Histogram,
  rpt_template: Files,
  rpt_history: Document,
  rpt_special: PieChart,
  data_ops: Odometer,
  data_risk: DataAnalysis,
  data_model: Cpu,
  accounts: User,
  rbac: Key,
} as const;

/** 顶栏标题：monitor 页会自己把活动告警数挂到标题上，其余用导航名。 */
const topTitle = computed(() => titleForPath(route.path));

/** 账号下拉的标签：姓名（登录名），与 v10 原型的展示一致。 */
const accountOptions = computed(() =>
  accounts.value.map((item) => ({
    value: item.login,
    label: item.name || item.login,
    disabled: item.status === 'DISABLED',
  })),
);

const visibleGroups = computed(() =>
  navGroups
    .filter((group) => can(group.perm))
    .map((group) => ({ ...group, items: group.items.filter((item) => can(item.perm)) }))
    .filter((group) => group.items.length > 0),
);

const isActive = (path: string) =>
  route.path === path || route.path.startsWith(`${path}/`);

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && navOpen.value) {
    navOpen.value = false;
    navButtonRef.value?.focus();
    return;
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    paletteOpen.value = true;
  }
}

watch(
  () => route.fullPath,
  () => {
    navOpen.value = false;
  },
);

watch(navOpen, (open) => {
  if (!open) return;
  void nextTick(() => {
    window.requestAnimationFrame(() => {
      navPanelRef.value?.querySelector<HTMLElement>('.item')?.focus();
    });
  });
});

/**
 * 切换账号后要回到有权限的第一个页面。
 * 否则从 Admin 切到「模型」角色时，当前停在没有权限的页面上会看到空白 ——
 * 既没有报错也没有指引，用户会以为系统坏了。
 */
watch(currentLogin, () => {
  const allowed = visibleGroups.value.flatMap((group) => group.items);
  if (allowed.some((item) => isActive(item.path))) return;
  const fallback = allowed[0];
  if (fallback) router.push(fallback.path);
});

// 项目切换会换掉全部数据，回到指标字典库这个「入口页」比停在告警页更符合预期。
watch(scope, (next, prev) => {
  if (next.project !== prev.project && route.path !== '/indicators') {
    router.push('/indicators');
  }
});

onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));

function scrollTop() {
  document.querySelector('.body')?.scrollTo({ top: 0, behavior: 'smooth' });
}

function goPortal(): void {
  window.location.assign(PORTAL_URL);
}
</script>

<template>
  <div class="app" :class="{ 'nav-open': navOpen }">
    <!-- 品牌区：占据顶栏左侧、与侧栏同宽，视觉上和侧栏连成一列 -->
    <div class="brand">
      <button
        ref="navButtonRef"
        class="navtoggle"
        type="button"
        :aria-label="navOpen ? '关闭主导航' : '打开主导航'"
        aria-controls="data-primary-nav"
        :aria-expanded="navOpen"
        @click="navOpen = !navOpen"
      >
        <el-icon :size="18"><Menu /></el-icon>
      </button>
      <div class="logo" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <ellipse cx="8" cy="4.4" rx="5.2" ry="2.1" />
          <path d="M2.8 4.4v7.2c0 1.16 2.33 2.1 5.2 2.1s5.2-.94 5.2-2.1V4.4" />
          <path d="M2.8 8c0 1.16 2.33 2.1 5.2 2.1s5.2-.94 5.2-2.1" />
        </svg>
      </div>
      <div class="brand__tx">
        <b>DataHub</b>
        <em>数据平台监控与告警</em>
      </div>
    </div>

    <header class="top" :inert="navOpen">
      <h1 class="ttl">{{ topTitle }}</h1>

      <div class="top__right">
        <el-select
          :model-value="scope.project"
          size="default"
          class="top__project"
          @update:model-value="setProject"
        >
          <el-option v-for="item in PROJECTS" :key="item.value" :label="item.label" :value="item.value" />
        </el-select>

        <button class="srch" type="button" @click="paletteOpen = true">
          <el-icon :size="14"><Search /></el-icon>
          <span>搜索指标 / 规则 / 告警…</span>
          <kbd>⌘K</kbd>
        </button>

        <el-select
          :model-value="currentLogin"
          size="default"
          class="top__account"
          @update:model-value="(login: string) => (currentLogin = login)"
        >
          <el-option
            v-for="item in accountOptions"
            :key="item.value"
            :label="item.label"
            :value="item.value"
            :disabled="item.disabled"
          />
        </el-select>

        <button
          class="portbtn"
          type="button"
          title="返回统一门户"
          aria-label="返回统一门户"
          @click="goPortal"
        >
          <el-icon :size="14"><HomeFilled /></el-icon>
          <span>门户</span>
        </button>
      </div>
    </header>

    <button
      class="navscrim"
      type="button"
      tabindex="-1"
      aria-hidden="true"
      @click="navOpen = false"
    />
    <aside class="side">
      <nav id="data-primary-nav" ref="navPanelRef" class="nav" aria-label="主导航">
        <template v-for="group in visibleGroups" :key="group.title || 'root'">
          <button
            v-if="group.title"
            class="grp"
            type="button"
            @click="collapsed[group.title] = !collapsed[group.title]"
          >
            <span>{{ group.title }}</span>
            <el-icon :size="10" class="grp__arw" :class="{ down: collapsed[group.title] }">
              <Connection />
            </el-icon>
          </button>
          <div v-show="!collapsed[group.title]" class="grp__body">
            <router-link
              v-for="item in group.items"
              :key="item.key"
              class="item"
              :class="{ on: isActive(item.path) }"
              :to="item.path"
            >
              <el-icon :size="15">
                <component :is="iconMap[item.key as keyof typeof iconMap] ?? Grid" />
              </el-icon>
              <span class="item__lb">{{ item.label }}</span>
              <span v-if="item.badge" class="pill" :class="{ warn: item.badgeTone === 'warn' }">
                {{ item.badge }}
              </span>
            </router-link>
          </div>
        </template>
      </nav>

      <div class="sfoot">
        <span class="sfoot__av">
          <el-icon :size="13"><UserFilled /></el-icon>
        </span>
        <span class="sfoot__tx">
          <em>已登录</em>
          <b>{{ currentAccount?.name ?? '—' }}</b>
        </span>
        <span class="sfoot__roles">
          {{ (currentAccount?.roles ?? []).map(roleLabel).join(' · ') || '无角色' }}
        </span>
      </div>
    </aside>

    <main class="main" :inert="navOpen">
      <div class="body">
        <div class="wrap" :class="{ wide: route.meta.wide }">
          <!-- 兜一层错误边界：单页渲染异常不应该把整个控制台带白屏。 -->
          <RouteBoundary>
            <router-view />
          </RouteBoundary>
        </div>
      </div>

      <!-- 右下悬浮工具条：方舟的竖向胶囊 + 圆形按钮，这里只保留最常用的两个 -->
      <div class="float">
        <button class="float__pill" type="button" @click="paletteOpen = true">
          <el-icon :size="14"><ChatLineSquare /></el-icon>
          <span>帮助</span>
        </button>
        <button class="float__dot" type="button" title="回到顶部" @click="scrollTop">
          <el-icon :size="14"><Top /></el-icon>
        </button>
      </div>
    </main>

    <CommandPalette v-model="paletteOpen" />
  </div>
</template>

<style scoped>
.app {
  display: grid;
  grid-template-columns: var(--side-w) minmax(0, 1fr);
  grid-template-rows: var(--top-h) minmax(0, 1fr);
  height: 100vh;
  height: 100dvh;
  background: var(--panel);
}

.navtoggle,
.navscrim {
  display: none;
}

/* ---------- 品牌 ---------- */
.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 var(--s4);
  background: var(--bg);
}
.logo {
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  width: 32px;
  height: 32px;
  border-radius: var(--r-md);
  background: var(--pri);
  color: #fff;
}
.brand__tx b {
  display: block;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: -0.01em;
}
.brand__tx em {
  display: block;
  font-style: normal;
  font-size: 11.5px;
  color: var(--t3);
  letter-spacing: 0.02em;
}

/* ---------- 顶栏 ---------- */
/* 顶栏没有下边框：它和侧栏同色，加了线反而会把「外壳」切碎。
   与内容区的分隔由内容区自己是白色来完成。 */
.top {
  display: flex;
  align-items: center;
  gap: var(--s4);
  padding: 0 var(--s6);
  background: var(--bg);
}
.ttl {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: -0.01em;
}
.top__right {
  display: flex;
  align-items: center;
  gap: var(--s3);
  margin-left: auto;
}
.top__project {
  width: 168px;
}
.top__account {
  width: 200px;
}
.portbtn {
  display: flex;
  align-items: center;
  gap: 5px;
  flex: 0 0 auto;
  height: var(--ctl-h);
  padding: 0 11px;
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
  background: var(--panel);
  color: var(--t2);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
  transition: border-color var(--dur) var(--ease), background-color var(--dur) var(--ease);
}
.portbtn:hover {
  border-color: var(--bd-strong);
  background: var(--panel-soft);
  color: var(--t1);
}
.srch {
  display: flex;
  align-items: center;
  gap: 7px;
  width: 288px;
  height: var(--ctl-h);
  padding: 0 10px;
  background: var(--panel);
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  color: var(--t3);
  font-family: inherit;
  font-size: 13.5px;
  cursor: text;
  transition: border-color var(--dur) var(--ease), background-color var(--dur) var(--ease);
}
.srch:hover {
  border-color: var(--bd-strong);
}
.srch span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.srch kbd {
  margin-left: auto;
  padding: 0 5px;
  background: var(--panel-soft);
  border: 1px solid var(--bd);
  border-radius: var(--r-xs);
  color: var(--t3);
  font-family: var(--mono);
  font-size: 11px;
  line-height: 18px;
}

/* ---------- 侧栏 ---------- */
.side {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg);
  /* 唯一的刻意分隔线：内容区是白色，本可以不给线，但浅色系在部分显示器上
     色差不足以分辨，加一条极浅描边做兜底。 */
  border-right: 1px solid var(--bd);
}
.nav {
  flex: 1;
  overflow-y: auto;
  padding: var(--s1) var(--s3) var(--s3);
}
.grp {
  display: flex;
  align-items: center;
  width: 100%;
  padding: var(--s4) var(--s2) 6px;
  border: none;
  background: none;
  color: var(--t3);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-align: left;
  cursor: pointer;
}
.grp__arw {
  margin-left: auto;
  transition: transform 0.32s cubic-bezier(0.32, 0.72, 0, 1);
  transform: rotate(90deg);
}
.grp__arw.down {
  transform: rotate(0deg);
}
.grp__body {
  padding-bottom: var(--s1);
}
/* 导航项 40px 高、15px 字重 500 —— 高度沿方舟侧栏的做法（比行高略松），
   字号比内容区正文（14px）大一档，是「导航可点击、正文可阅读」的层级暗示。 */
.item {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 40px;
  padding: 0 12px;
  margin-bottom: 2px;
  border-radius: var(--r-md);
  color: var(--t2);
  font-size: 15px;
  font-weight: 500;
  transition: background-color var(--dur) var(--ease), color var(--dur) var(--ease);
}
.item:hover {
  background: var(--panel-tint);
  color: var(--t1);
}
.item.on {
  background: var(--pri-soft);
  color: var(--pri-ink);
  font-weight: 600;
}
.item__lb {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pill {
  padding: 0 7px;
  border-radius: var(--r-sm);
  background: var(--panel-tint);
  color: var(--t2);
  font-size: 11.5px;
  font-weight: 600;
  line-height: 19px;
  font-variant-numeric: tabular-nums;
}
.item.on .pill {
  background: var(--panel);
  color: var(--pri-ink);
}
.pill.warn {
  background: var(--red-bg);
  color: var(--red);
}

.sfoot {
  display: flex;
  align-items: center;
  gap: var(--s2);
  padding: var(--s3) var(--s4);
  border-top: 1px solid var(--bd);
}
.sfoot__av {
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  width: 24px;
  height: 24px;
  border-radius: var(--r-sm);
  background: var(--pri-soft);
  color: var(--pri-ink);
}
.sfoot__tx {
  min-width: 0;
  line-height: 1.3;
}
.sfoot__tx em {
  display: block;
  font-style: normal;
  font-size: 11px;
  color: var(--t3);
}
.sfoot__tx b {
  display: block;
  font-size: 13px;
  font-weight: 600;
}
.sfoot__roles {
  margin-left: auto;
  max-width: 88px;
  color: var(--t3);
  font-size: 11.5px;
  text-align: right;
  line-height: 1.3;
}

/* ---------- 主区 ---------- */
.main {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
  background: var(--panel);
}
.body {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  padding: var(--s7) var(--s7) 80px;
}
.wrap {
  max-width: var(--wrap);
}
.wrap.wide {
  max-width: var(--wrap-wide);
}

/* ---------- 右下悬浮工具条 ---------- */
.float {
  position: absolute;
  right: 0;
  bottom: 88px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--s3);
}
.float__pill,
.float__dot {
  display: grid;
  place-items: center;
  border: 1px solid var(--bd);
  background: var(--panel);
  color: var(--t2);
  font-family: inherit;
  cursor: pointer;
  box-shadow: var(--sh-float);
  transition: color var(--dur) var(--ease), border-color var(--dur) var(--ease);
}
.float__pill:hover,
.float__dot:hover {
  color: var(--pri);
  border-color: var(--pri-line);
}
/* 竖向文字胶囊：方舟的「在线咨询」就是这一形态 */
.float__pill {
  gap: 4px;
  width: 40px;
  padding: 12px 0;
  border-radius: var(--r-xl) 0 0 var(--r-xl);
  border-right: none;
}
.float__pill span {
  writing-mode: vertical-rl;
  font-size: 13px;
  letter-spacing: 0.08em;
}
.float__dot {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  border-right: none;
  border-radius: var(--r-xl) 0 0 var(--r-xl);
}

@media (max-width: 1280px) {
  .srch {
    width: 176px;
  }
  .srch span {
    display: none;
  }
}
@media (max-width: 1024px) {
  .float {
    display: none;
  }
}

@media (max-width: 900px) {
  .app {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: var(--top-h) var(--top-h) minmax(0, 1fr);
    grid-template-areas:
      'brand'
      'top'
      'main';
  }
  .brand {
    padding: 0 var(--s3);
  }
  .navtoggle {
    display: grid;
    place-items: center;
    flex: 0 0 auto;
    width: var(--ctl-h);
    height: var(--ctl-h);
    padding: 0;
    border: 1px solid var(--bd);
    border-radius: var(--r-sm);
    background: var(--panel);
    color: var(--t2);
    cursor: pointer;
  }
  .top {
    padding: 0 var(--s3);
    gap: var(--s2);
  }
  .ttl {
    display: none;
  }
  .top__right {
    width: 100%;
    gap: var(--s2);
  }
  .top__project {
    width: 110px;
  }
  .top__account {
    width: min(160px, 42vw);
  }
  .srch {
    width: var(--ctl-h);
    justify-content: center;
    padding: 0;
    cursor: pointer;
  }
  .srch span,
  .srch kbd {
    display: none;
  }
  .portbtn {
    width: var(--ctl-h);
    justify-content: center;
    padding: 0;
  }
  .portbtn span {
    display: none;
  }
  .side {
    position: fixed;
    z-index: 100;
    top: calc(var(--top-h) + var(--top-h));
    bottom: 0;
    left: 0;
    width: min(84vw, var(--side-w));
    transform: translateX(-100%);
    visibility: hidden;
    box-shadow: var(--sh-pop);
    transition:
      transform var(--dur) var(--ease),
      visibility var(--dur) var(--ease);
  }
  .nav-open .side {
    transform: translateX(0);
    visibility: visible;
  }
  .navscrim {
    display: block;
    position: fixed;
    z-index: 90;
    inset: calc(var(--top-h) + var(--top-h)) 0 0;
    padding: 0;
    border: 0;
    background: rgba(11, 11, 15, 0.28);
    opacity: 0;
    pointer-events: none;
    transition: opacity var(--dur) var(--ease);
  }
  .nav-open .navscrim {
    opacity: 1;
    pointer-events: auto;
  }
  .item {
    height: 44px;
    font-size: 14px;
  }
  .body {
    padding: var(--s4) var(--s4) var(--s8);
  }
}
</style>
