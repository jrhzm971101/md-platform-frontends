<script setup lang="ts">
/*
 * 告警详情抽屉：规则条件回放 + 处置表单 + 处置记录。
 *
 * 用抽屉而不是弹窗：处置告警时用户需要一边看「当时的条件与阈值」
 * 一边写结论，抽屉只占右侧 520px，左侧列表还在，可以对照着看。
 */
import { computed, ref, watch } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { ElMessage } from 'element-plus';
import { closeAlert, muteAlert } from '@/api/alerts';
import { fetchRules } from '@/api/rules';
import { queryKeys } from '@/lib/queryKeys';
import { scope } from '@/lib/projectScope';
import { formatDateTime, formatRelative, formatSilence } from '@/lib/format';
import { currentLogin } from '@/lib/session';
import type { AlertEvent } from '@/api/types';
import LevelBadge from './ui/LevelBadge.vue';
import AppBadge from './ui/AppBadge.vue';
import StatusDot from './ui/StatusDot.vue';
import KVList from './ui/KVList.vue';
import { formatConditionGroups } from '@/lib/condition';

const props = defineProps<{ alert: AlertEvent | null }>();
const open = defineModel<boolean>({ default: false });
const emit = defineEmits<{ analyze: [alertId: number] }>();

const queryClient = useQueryClient();
const resolution = ref('');
const muteMinutes = ref(60);

const rulesQuery = useQuery({
  queryKey: computed(() => queryKeys.rules()),
  queryFn: () => fetchRules(scope.value.project),
});

const rule = computed(() =>
  (rulesQuery.data.value ?? []).find((item) => item.id === props.alert?.ruleId),
);

const conditionText = computed(() => (rule.value ? formatConditionGroups(rule.value.groups) : '—'));

const statusText = computed(() => {
  switch (props.alert?.status) {
    case 'ACTIVE':
      return '活动';
    case 'MUTED':
      return '已屏蔽';
    case 'CLOSED':
      return '已关闭';
    default:
      return '—';
  }
});

const statusTone = computed(() => {
  switch (props.alert?.status) {
    case 'ACTIVE':
      return 'run' as const;
    case 'MUTED':
      return 'wait' as const;
    default:
      return 'ok' as const;
  }
});

watch(open, (value) => {
  if (value) resolution.value = '';
});

const invalidate = () => {
  queryClient.invalidateQueries({ queryKey: queryKeys.alerts() });
  queryClient.invalidateQueries({ queryKey: queryKeys.monitor() });
};

const closeMutation = useMutation({
  mutationFn: (id: number) => closeAlert(id, resolution.value, currentLogin.value),
  onSuccess: () => {
    invalidate();
    ElMessage.success('告警已关闭');
    open.value = false;
  },
  onError: (error: Error) => ElMessage.error(error.message),
});

const muteMutation = useMutation({
  mutationFn: (id: number) => muteAlert(id, muteMinutes.value),
  onSuccess: () => {
    invalidate();
    ElMessage.success(`已屏蔽 ${formatSilence(muteMinutes.value)}`);
  },
  onError: (error: Error) => ElMessage.error(error.message),
});
</script>

<template>
  <el-drawer v-model="open" size="520px" :with-header="false" class="alert-drawer">
    <template v-if="alert">
      <header class="ah">
        <div class="ah__top">
          <LevelBadge :level="alert.level" />
          <span class="ah__status"><StatusDot :tone="statusTone" :pulse="alert.status === 'ACTIVE'" />{{ statusText }}</span>
          <span class="ah__id mono">#{{ alert.id }}</span>
        </div>
        <h2>{{ alert.ruleName }}</h2>
      </header>

      <section class="sec">
        <h3>异常简述</h3>
        <p class="sum">{{ alert.summary }}</p>
      </section>

      <section class="sec">
        <h3>告警上下文</h3>
        <KVList
          :items="[
            { label: '项目', value: alert.project },
            { label: '数据日期', value: alert.dataDate, mono: true },
            { label: '命中次数', value: String(alert.hitCount) },
            { label: '首次出现', value: formatDateTime(alert.firstSeenAt) },
            { label: '最近出现', value: `${formatRelative(alert.lastSeenAt)}（${formatDateTime(alert.lastSeenAt)}）` },
            { label: '评估周期', value: rule?.cycle ?? '—' },
            { label: '连续命中', value: rule ? `${rule.hitTimes} 次` : '—' },
            { label: '静默期', value: rule ? formatSilence(rule.silence) : '—' },
          ]"
        />
      </section>

      <section class="sec">
        <h3>触发条件</h3>
        <div class="cond mono">{{ conditionText }}</div>
        <p v-if="rule?.desc" class="hint mt">{{ rule.desc }}</p>
        <div v-if="rule" class="recv">
          <span class="hint">通知对象</span>
          <span v-for="name in rule.receivers" :key="name" class="tag-chip">{{ name }}</span>
          <span v-for="channel in rule.channels" :key="channel" class="tag-chip">{{ channel }}</span>
        </div>
      </section>

      <section v-if="alert.status === 'CLOSED'" class="sec">
        <h3>处置记录</h3>
        <div class="resolved">
          <div class="resolved__top">
            <AppBadge variant="ok">已关闭</AppBadge>
            <span class="hint">{{ alert.resolvedBy }} · {{ formatDateTime(alert.resolvedAt) }}</span>
          </div>
          <p>{{ alert.resolution }}</p>
        </div>
      </section>

      <section v-else class="sec">
        <h3>处置</h3>
        <el-input
          v-model="resolution"
          type="textarea"
          :rows="3"
          maxlength="300"
          show-word-limit
          placeholder="填写处置结论，例如：确认为上游视图采集失败，已重跑任务并补数"
        />
        <div class="acts">
          <el-button
            type="primary"
            :loading="closeMutation.isPending.value"
            :disabled="!resolution.trim()"
            @click="closeMutation.mutate(alert.id)"
          >
            关闭告警
          </el-button>
          <el-select v-model="muteMinutes" style="width: 132px">
            <el-option :value="30" label="屏蔽 30 分钟" />
            <el-option :value="60" label="屏蔽 1 小时" />
            <el-option :value="360" label="屏蔽 6 小时" />
            <el-option :value="1440" label="屏蔽 24 小时" />
          </el-select>
          <el-button
            :loading="muteMutation.isPending.value"
            @click="muteMutation.mutate(alert.id)"
          >
            屏蔽
          </el-button>
        </div>
        <p v-if="alert.mutedUntil" class="hint mt">
          当前屏蔽到期时间：{{ formatDateTime(alert.mutedUntil) }}
        </p>
      </section>

      <section class="sec">
        <el-button :disabled="!alert" @click="emit('analyze', alert.id)">
          AI 智能归因分析
        </el-button>
        <span class="hint ml">分析结论会落在告警上，其他人打开同一条告警也能看到。</span>
      </section>
    </template>

    <div v-else class="loading">未选择告警</div>
  </el-drawer>
</template>

<style scoped>
.ah {
  padding-bottom: var(--s4);
  border-bottom: 1px solid var(--bd);
}
.ah__top {
  display: flex;
  align-items: center;
  gap: var(--s2);
  margin-bottom: var(--s2);
}
.ah__status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--t2);
  font-size: 13px;
}
.ah__id {
  margin-left: auto;
  color: var(--t3);
}
.ah h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.45;
}

.sec {
  padding: var(--s4) 0;
  border-bottom: 1px solid var(--bd-soft);
}
.sec:last-child {
  border-bottom: none;
}
.sec h3 {
  margin: 0 0 var(--s3);
}

.sum {
  margin: 0;
  color: var(--t1);
  font-size: 13.5px;
  line-height: 1.75;
}

.cond {
  padding: 10px 12px;
  background: var(--panel-sunken);
  border: 1px solid var(--bd-soft);
  border-radius: var(--r-md);
  color: var(--t1);
  font-size: 12.5px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}

.recv {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: var(--s3);
}

.resolved {
  padding: var(--s3);
  border: 1px solid var(--grn-line);
  border-radius: var(--r-md);
  background: var(--grn-bg);
}
.resolved__top {
  display: flex;
  align-items: center;
  gap: var(--s2);
  margin-bottom: 6px;
}
.resolved p {
  margin: 0;
  color: var(--t1);
  font-size: 13.5px;
  line-height: 1.7;
}

.acts {
  display: flex;
  align-items: center;
  gap: var(--s2);
  margin-top: var(--s3);
}
.ml {
  margin-left: var(--s2);
}
</style>

<style>
/* 抽屉本体不要内边距，分区靠 .sec 自己的上下 padding 控制节奏 */
.alert-drawer .el-drawer__body {
  padding: var(--s5);
}
</style>

