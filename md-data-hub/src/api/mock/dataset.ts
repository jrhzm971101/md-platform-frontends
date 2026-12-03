/*
 * DataHub 演示数据。
 *
 * 指标 / 规则 / 告警三份种子数据来自产品原型（v10 原型页面）的实际口径，
 * 不是随手编的占位串：指标名、宽表名、SQL 路径、阈值都按数仓现状写，
 * 目的是让前端在没有后端的情况下也能完整跑通 14 个页面。
 * 接入真实后端时把 VITE_USE_MOCK 置为 false，api/* 的返回类型不变。
 *
 * 时间戳一律基于「加载时刻」相对生成，而不是写死日期 ——
 * 写死日期的话，过几天打开页面，所有告警都会显示「87 天前」。
 */
import type {
  Account,
  AlertEvent,
  AnalyticsPayload,
  AiAnalysis,
  AiBaselineRow,
  AiConclusion,
  AiDimensionRow,
  AiLinkStep,
  Channel,
  IndicatorDetail,
  IndicatorSummary,
  MonitorPayload,
  PermissionNode,
  ReportRecord,
  ReportSchedule,
  ReportTemplate,
  Role,
  Rule,
  RuleCondition,
  SpecialReportTemplate,
  Tone,
} from '../types';
import { formatConditionGroups } from '@/lib/condition';

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

const now = () => Date.now();
const agoMinutes = (m: number) => new Date(now() - m * MINUTE).toISOString();
const agoHours = (h: number) => new Date(now() - h * HOUR).toISOString();
const agoDays = (d: number) => new Date(now() - d * DAY).toISOString();

/**
 * 推送任务的「下次运行」：从今天该时点起，已经过了就按周期顺延。
 *
 * 原来直接写 atTime(0, '08:30')，下午打开页面就会显示
 * 「下次运行 08:30 · 3 小时前」—— 「下次」跑到过去是自相矛盾的。
 */
function nextRun(cycle: ReportSchedule['cycle'], hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  if (cycle === '每月') {
    if (d.getTime() <= now()) d.setMonth(d.getMonth() + 1);
  } else if (cycle === '每周') {
    if (d.getTime() <= now()) d.setDate(d.getDate() + 7);
  } else {
    while (d.getTime() <= now()) d.setDate(d.getDate() + 1);
  }
  return d.toISOString();
}

/** 「上次运行」同理往回推，保证一定落在过去。 */
function lastRun(cycle: ReportSchedule['cycle'], hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  if (d.getTime() >= now()) {
    if (cycle === '每月') d.setMonth(d.getMonth() - 1);
    else if (cycle === '每周') d.setDate(d.getDate() - 7);
    else d.setDate(d.getDate() - 1);
  }
  return d.toISOString();
}

/**
 * 稳定伪随机：同一台机器每次刷新拿到的序列一致。
 * 用 Math.random() 的话，每次热更新走势图都会跳一下，看起来像数据在抖。
 *
 * 先把种子散列一次：Park-Miller 的第一个输出是种子的线性函数，
 * 而这里的种子多是 index 递增出来的（index、index*613、1000+index），
 * 种子只差常数时首个输出几乎相同 —— 直接取第一抽会把整条序列压成一条直线
 * （走势图首条线变水平、26 条历史报表的文件大小全一样）。
 */
function seeded(seed: number) {
  let state = hashSeed(seed) % 2147483647;
  if (state <= 0) state += 2147483646;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

/** 整数雪崩散列，让相邻种子的输出互不相关（murmur3 收尾函数的常见写法）。 */
function hashSeed(seed: number): number {
  let value = seed | 0;
  value = Math.imul(value ^ (value >>> 16), 0x45d9f3b);
  value = Math.imul(value ^ (value >>> 16), 0x45d9f3b);
  return value ^ (value >>> 16);
}

/* ============================================================ 指标字典 */

type IndicatorSeed = [
  name: string,
  desc: string,
  type: IndicatorSummary['type'],
  granularity: IndicatorSummary['granularity'],
  freq: string,
  project: string,
  table: string,
  sql: string,
  status: IndicatorSummary['status'],
  baseValue: number | string,
  unit: string,
  owner: string,
  tags: string[],
];

const INDICATOR_SEED: IndicatorSeed[] = [
  // ---------- 转化漏斗 ----------
  ['新客opt-in注册成功率', '新客 opt-in 注册成功率(%)，口径：注册成功数 / 发起注册数', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Uganda', 'mfs_lending_api_v101_vw', 'etl/ug/reg_success_rate.sql', 'ONLINE', 98.5, '%', '运营', ['漏斗', '核心']],
  ['新客授信通过率', '新客授信审批通过率(%)，口径：风控 PASS 数 / 总申请数', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Uganda', 'credit_decision_vw', 'etl/ug/credit_pass_rate.sql', 'ONLINE', 72.3, '%', '风控', ['漏斗', '核心']],
  ['首贷申请转化率', '首次申请贷款用户 / 新注册用户(%)', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Uganda', 'first_loan_funnel_vw', 'etl/ug/first_loan_rate.sql', 'ONLINE', 45.8, '%', '运营', ['漏斗']],
  ['复贷率', '30 天内再次借款用户占比(%)', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Uganda', 'repeat_loan_vw', 'etl/ug/repeat_rate.sql', 'ONLINE', 62.1, '%', '运营', ['留存']],
  ['额度使用率', '已用额度 / 总授信额度(%)', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Uganda', 'credit_utilization_vw', 'etl/ug/credit_util.sql', 'ONLINE', 58.3, '%', '风控', ['额度']],

  // ---------- 交易与还款 ----------
  ['银行卡绑定成功率', '用户绑卡成功率(%)', 'NUMERIC', 'HOURLY', '每小时', 'MTN-Uganda', 'bank_card_bind_vw', 'etl/ug/bind_card_rate.sql', 'ONLINE', 96.8, '%', '运营', ['支付']],
  ['还款成功率', '用户还款成功率(%)，口径：还款成功笔数 / 发起还款笔数', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Uganda', 'repayment_vw', 'etl/ug/repay_rate.sql', 'ONLINE', 99.1, '%', '运营', ['支付', '核心']],
  ['放款成功率', '放款请求成功率(%)，口径：放款成功笔数 / 发起放款笔数', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Uganda', 'disbursement_vw', 'etl/ug/disburse_rate.sql', 'ONLINE', 97.5, '%', '运营', ['支付', '核心']],
  ['MoMo放款到账成功率', '放款到达 MoMo 钱包的成功率(%)', 'NUMERIC', 'HOURLY', '每小时', 'MTN-Uganda', 'momo_disburse_vw', 'etl/ug/momo_disburse_rate.sql', 'ONLINE', 94.2, '%', '运维', ['支付']],
  ['MoMo交易成功率', 'MoMo 支付交易成功率(%)', 'NUMERIC', 'HOURLY', '每小时', 'MTN-Uganda', 'momo_transaction_vw', 'etl/ug/momo_txn_rate.sql', 'ONLINE', 97.5, '%', '运营', ['支付']],
  ['交易总额', '每日交易总金额(元)', 'STATISTICAL', 'DAILY', '每日08:00', 'MTN-Uganda', 'transaction_summary_vw', 'etl/ug/txn_total.sql', 'ONLINE', 15_800_000, '元', '运营', ['规模']],
  ['交易笔数', '每日成功交易总笔数', 'STATISTICAL', 'DAILY', '每日08:00', 'MTN-Uganda', 'transaction_summary_vw', 'etl/ug/txn_count.sql', 'ONLINE', 92_000, '笔', '运营', ['规模']],

  // ---------- 资产质量 ----------
  ['逾期率DPD7+', '逾期 7 天以上贷款余额占比(%)', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Uganda', 'overdue_dpd_vw', 'etl/ug/dpd7_rate.sql', 'ONLINE', 5.8, '%', '风控', ['资产质量']],
  ['逾期率DPD30+', '逾期 30 天以上贷款余额占比(%)', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Uganda', 'overdue_dpd_vw', 'etl/ug/dpd30_rate.sql', 'ONLINE', 3.2, '%', '风控', ['资产质量', '核心']],
  ['逾期率DPD90+', '逾期 90 天以上贷款余额占比(%)，严重坏账红线', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Uganda', 'overdue_dpd_vw', 'etl/ug/dpd90_rate.sql', 'ONLINE', 1.2, '%', '风控', ['资产质量']],
  ['催收回收率', '逾期后成功回收金额 / 逾期总金额(%)', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Uganda', 'collection_recovery_vw', 'etl/ug/collection_rate.sql', 'ONLINE', 78.5, '%', '风控', ['催收']],
  ['在贷余额', '当前所有未结清贷款余额总和(元)', 'NUMERIC', 'DAILY', 'T+1 日终', 'MTN-Uganda', 'loan_balance_vw', 'etl/ug/loan_balance.sql', 'ONLINE', 356_000_000, '元', '风控', ['规模']],
  ['T+0放款金额', '当日放款总金额(元)', 'NUMERIC', 'HOURLY', '每小时', 'MTN-Uganda', 'disbursement_vw', 'etl/ug/t0_disburse_amt.sql', 'ONLINE', 12_580_000, '元', '运营', ['规模']],
  ['T+0放款笔数', '当日放款总笔数', 'NUMERIC', 'HOURLY', '每小时', 'MTN-Uganda', 'disbursement_vw', 'etl/ug/t0_disburse_cnt.sql', 'ONLINE', 8_920, '笔', '运营', ['规模']],
  ['资金沉淀余额', '用户钱包余额总和(元)', 'STATISTICAL', 'DAILY', 'T+1 日终', 'MTN-Uganda', 'wallet_balance_vw', 'etl/ug/wallet_balance.sql', 'ONLINE', 356_000_000, '元', '风控', ['规模']],

  // ---------- 用户规模 ----------
  ['日活用户数', '每日活跃用户数', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Uganda', 'user_behavior_daily_vw', 'etl/ug/dau.sql', 'ONLINE', 285_000, '人', '运营', ['规模']],
  ['新增注册用户数', '每日新增注册用户数', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Uganda', 'user_register_daily_vw', 'etl/ug/new_users.sql', 'ONLINE', 3_200, '人', '运营', ['规模']],
  ['客诉率', '客诉工单数 / 总交易笔数(‰)', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Uganda', 'customer_complaint_vw', 'etl/ug/complaint_rate.sql', 'ONLINE', 1.8, '‰', '运营', ['体验']],
  ['客户触达成功率', '短信 / USSD 推送触达成功率(%)', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Uganda', 'customer_reach_vw', 'etl/ug/reach_rate.sql', 'ONLINE', 88.3, '%', '运营', ['触达']],
  ['短信日发送量', 'Digiops 每日短信发送总量', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Uganda', 'sms_daily_stats_vw', 'etl/ug/sms_daily.sql', 'ONLINE', 12_500, '条', '运营', ['触达']],

  // ---------- 状态型 ----------
  ['账单状态', '账单当前状态: ACTIVE / PAIDOFF / OVERDUE / CANCELLED', 'STATE', 'REALTIME', '实时', 'MTN-Uganda', 'bill_info_vw', 'etl/ug/bill_status.sql', 'ONLINE', 'PAIDOFF', '', '风控', ['状态']],
  ['MoMo通道状态', 'MoMo 支付通道状态: NORMAL / DEGRADED / DOWN', 'STATE', 'REALTIME', '实时', 'MTN-Uganda', 'momo_channel_vw', 'etl/ug/momo_channel.sql', 'ONLINE', 'NORMAL', '', '运维', ['状态', '核心']],
  ['支付通道状态', '支付通道连接: NORMAL / DEGRADED / DOWN / MAINTENANCE', 'STATE', 'HOURLY', '每小时', 'MTN-Uganda', 'payment_channel_vw', 'etl/ug/pay_channel_status.sql', 'ONLINE', 'NORMAL', '', '运维', ['状态']],
  ['风控决策结果', '风控决策: PASS / REJECT / REVIEW / MANUAL', 'STATE', 'REALTIME', '实时', 'MTN-Uganda', 'credit_decision_vw', 'etl/ug/risk_decision.sql', 'ONLINE', 'PASS', '', '风控', ['状态']],
  ['数据源采集状态', '数据采集状态: COMPLETE / PARTIAL / MISSING / TIMEOUT', 'STATE', 'DAILY', '每日08:00', 'MTN-Uganda', 'data_collection_vw', 'etl/ug/data_collect_status.sql', 'ONLINE', 'COMPLETE', '', '数据', ['状态', '核心']],
  ['数据同步链路状态', 'EVA 库 → 业务数仓同步状态: NORMAL / DELAYED / BROKEN', 'STATE', 'HOURLY', '每小时', 'MTN-Uganda', 'data_sync_status_vw', 'etl/ug/data_sync.sql', 'ONLINE', 'NORMAL', '', '数据', ['状态']],
  ['标签计算任务状态', 'Flink 标签计算任务状态: RUNNING / FAILED / STOPPED / UNKNOWN', 'STATE', 'HOURLY', '每小时', 'MTN-Uganda', 'flink_job_status_vw', 'etl/ug/flink_label_status.sql', 'ONLINE', 'RUNNING', '', '数据', ['状态']],
  ['BE节点状态', 'Doris BE 节点健康状态: ONLINE / OFFLINE / CRASHED', 'STATE', 'REALTIME', '实时', 'MTN-Uganda', 'doris_be_status_vw', 'etl/ug/doris_be.sql', 'ONLINE', 'ONLINE', '', '研发', ['状态']],
  ['名单数据同步状态', '黑白名单数据同步状态: SYNCED / OUTDATED / FAILED', 'STATE', 'DAILY', '每日08:00', 'MTN-Uganda', 'list_sync_status_vw', 'etl/ug/list_sync.sql', 'ONLINE', 'SYNCED', '', '风控', ['状态']],
  ['额度离散度异常标记', '同批次用户额度分布异常标记: NORMAL / TOO_UNIFORM / TOO_HIGH', 'STATE', 'DAILY', '每日08:00', 'MTN-Uganda', 'limit_dispersion_vw', 'etl/ug/limit_dispersion.sql', 'ONLINE', 'NORMAL', '', '风控', ['状态']],
  ['风控策略执行状态', '风控策略引擎状态: RUNNING / DEGRADED / STOPPED', 'STATE', 'REALTIME', '实时', 'MTN-Uganda', 'risk_engine_status_vw', 'etl/ug/risk_engine.sql', 'ONLINE', 'RUNNING', '', '风控', ['状态']],

  // ---------- 风控专项 ----------
  ['黑名单命中率', '申请用户命中黑名单的占比(%)', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Uganda', 'blacklist_check_vw', 'etl/ug/blacklist_hit.sql', 'ONLINE', 8.5, '%', '风控', ['名单']],
  ['白名单通过率', '白名单内用户申请通过的占比(%)', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Uganda', 'whitelist_check_vw', 'etl/ug/whitelist_pass.sql', 'ONLINE', 95.3, '%', '风控', ['名单']],
  ['额度配置成功率', '风控额度赋值成功率(%)，口径：额度写入成功数 / 总配置数', 'NUMERIC', 'HOURLY', '每小时', 'MTN-Uganda', 'credit_limit_config_vw', 'etl/ug/limit_config_rate.sql', 'ONLINE', 98.8, '%', '风控', ['额度']],
  ['超额放款笔数', '放款金额超过授信额度的异常笔数', 'NUMERIC', 'HOURLY', '每小时', 'MTN-Uganda', 'overlimit_disburse_vw', 'etl/ug/overlimit_cnt.sql', 'ONLINE', 3, '笔', '风控', ['额度']],

  // ---------- 模型团队 ----------
  ['模型PSI值', '模型 Population Stability Index，> 0.25 表示分布显著偏移', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Uganda', 'model_monitor_vw', 'etl/ug/model_psi.sql', 'ONLINE', 0.12, '', '模型', ['模型监控']],
  ['模型特征缺失率', '模型入模特征的空值占比(%)', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Uganda', 'model_monitor_vw', 'etl/ug/model_feature_null.sql', 'ONLINE', 1.5, '%', '模型', ['模型监控']],
  ['模型推理耗时', '风控模型单次推理平均耗时(ms)', 'NUMERIC', 'HOURLY', '每小时', 'MTN-Uganda', 'model_monitor_vw', 'etl/ug/model_latency.sql', 'ONLINE', 85, 'ms', '模型', ['模型监控']],
  ['模型A/B分流比例', '实验组 vs 对照组流量分配偏差(%)', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Uganda', 'ab_test_vw', 'etl/ug/ab_split.sql', 'ONLINE', 2.1, '%', '模型', ['实验']],

  // ---------- 研发团队 ----------
  ['Redis内存使用率', 'Redis 实例内存使用率(%)', 'NUMERIC', 'REALTIME', '实时', 'MTN-Uganda', 'redis_monitor_vw', 'etl/ug/redis_mem.sql', 'ONLINE', 35.2, '%', '研发', ['中间件']],
  ['API错误率', '5xx / 4xx 错误响应占比(%)', 'NUMERIC', 'REALTIME', '实时', 'MTN-Uganda', 'api_gateway_log_vw', 'etl/ug/api_error_rate.sql', 'ONLINE', 0.8, '%', '研发', ['服务']],
  ['API平均响应时间', 'LMS / risk-open-api 平均响应时间(ms)', 'NUMERIC', 'REALTIME', '实时', 'MTN-Uganda', 'api_gateway_log_vw', 'etl/ug/api_latency.sql', 'ONLINE', 120, 'ms', '研发', ['服务']],
  ['K8s Pod重启次数', '生产环境 Pod 异常重启累计次数', 'NUMERIC', 'HOURLY', '每小时', 'MTN-Uganda', 'k8s_pod_status_vw', 'etl/ug/k8s_restart.sql', 'ONLINE', 0, '次', '研发', ['服务']],
  ['数据库连接池使用率', 'DB 连接池使用占比(%)', 'NUMERIC', 'REALTIME', '实时', 'MTN-Uganda', 'db_pool_vw', 'etl/ug/db_pool.sql', 'ONLINE', 45, '%', '研发', ['服务']],

  // ---------- Ghana ----------
  ['新客opt-in注册成功率', 'Ghana 新客 opt-in 注册成功率(%)', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Ghana', 'mfs_lending_api_v101_vw_gh', 'etl/gh/reg_success_rate.sql', 'ONLINE', 96.3, '%', '运营', ['漏斗', '核心']],
  ['新客授信通过率', 'Ghana 新客授信审批通过率(%)', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Ghana', 'credit_decision_vw_gh', 'etl/gh/credit_pass_rate.sql', 'ONLINE', 68.4, '%', '风控', ['漏斗', '核心']],
  ['逾期率DPD30+', 'Ghana 逾期 30 天以上贷款余额占比(%)', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Ghana', 'overdue_dpd_vw_gh', 'etl/gh/dpd30_rate.sql', 'ONLINE', 2.8, '%', '风控', ['资产质量', '核心']],
  ['T+0放款金额', 'Ghana 当日放款总金额(元)', 'NUMERIC', 'HOURLY', '每小时', 'MTN-Ghana', 'disbursement_vw_gh', 'etl/gh/t0_disburse_amt.sql', 'ONLINE', 8_900_000, '元', '运营', ['规模']],
  ['还款成功率', 'Ghana 用户还款成功率(%)', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Ghana', 'repayment_vw_gh', 'etl/gh/repay_rate.sql', 'ONLINE', 98.2, '%', '运营', ['支付']],
  ['日活用户数', 'Ghana 每日活跃用户数', 'NUMERIC', 'DAILY', '每日08:00', 'MTN-Ghana', 'user_behavior_daily_vw_gh', 'etl/gh/dau.sql', 'ONLINE', 195_000, '人', '运营', ['规模']],
  ['MoMo通道状态', 'Ghana MoMo 通道状态: NORMAL / DEGRADED / DOWN', 'STATE', 'REALTIME', '实时', 'MTN-Ghana', 'momo_channel_vw_gh', 'etl/gh/momo_channel.sql', 'ONLINE', 'NORMAL', '', '运维', ['状态', '核心']],
  ['数据源采集状态', 'Ghana 数据采集状态: COMPLETE / PARTIAL / MISSING / TIMEOUT', 'STATE', 'DAILY', '每日08:00', 'MTN-Ghana', 'data_collection_vw_gh', 'etl/gh/data_collect_status.sql', 'ONLINE', 'COMPLETE', '', '数据', ['状态', '核心']],
];

const SQL_BODIES: Record<string, string> = {
  default:
    '-- 指标口径 SQL（只读，修改需走数仓变更流程）\nSELECT\n  dt,\n  COUNT(DISTINCT user_id) FILTER (WHERE status = \'SUCCESS\') * 100.0\n    / NULLIF(COUNT(DISTINCT user_id), 0) AS metric_value\nFROM {{table}}\nWHERE dt = \'${bizdate}\'\n  AND project = \'{{project}}\'\nGROUP BY dt;',
};

let indicatorSeq = 0;
export const indicators: IndicatorSummary[] = INDICATOR_SEED.map(
  ([name, desc, type, granularity, freq, project, table, sql, status, baseValue, unit, owner, tags]) => ({
    id: ++indicatorSeq,
    name,
    desc,
    type,
    granularity,
    freq,
    project,
    table,
    sql,
    status,
    baseValue,
    unit,
    owner,
    tags,
    visibility: 'PUBLISHED' as const,
    // 关联告警条数在 rules 生成后回填，见下方 syncIndicatorRuleCount()
    ruleCount: 0,
    updatedAt: agoDays(1 + (indicatorSeq % 9)),
  }),
);

export function indicatorByName(name: string, project = 'MTN-Uganda'): IndicatorSummary {
  const hit = indicators.find((item) => item.name === name && item.project === project);
  if (!hit) throw new Error(`mock 指标种子里没有「${name}」@${project}`);
  return hit;
}

/* ============================================================ 告警规则 */

/**
 * 规则种子：条件用「指标名 + 操作符 + 阈值 + 窗口」描述，
 * 生成时再把指标名解析成 id。这样种子表可读，也不怕指标顺序调整。
 */
interface RuleSeed {
  name: string;
  desc: string;
  level: Rule['level'];
  cycle: string;
  /** OR 组；每组内部是 AND。 */
  groups: Array<Array<[string, RuleCondition['op'], string, RuleCondition['window']]>>;
  hitTimes: number;
  cumulativeHit: number;
  receivers: string[];
  channels: Channel[];
  silence?: number;
  enabled?: boolean;
  project?: string;
}

const RULE_SEED: RuleSeed[] = [
  // ---------- P0：链路级阻断 ----------
  {
    name: '【P0】新客opt-in注册成功率-数据源异常',
    desc: '注册成功率 < 90 且数据源采集异常，影响新客转化全链路。对应 UG WalletRegTimeRule 事件。',
    level: 'P0',
    cycle: '15min',
    groups: [
      [
        ['新客opt-in注册成功率', '<', '90', '7D_AVG'],
        ['数据源采集状态', 'IN', 'MISSING,TIMEOUT', 'current'],
      ],
    ],
    hitTimes: 1,
    cumulativeHit: 15,
    receivers: ['zhangsan', 'lisi'],
    channels: ['WECOM', 'EMAIL', 'INNER_MSG'],
  },
  {
    name: '【P0】逾期率DPD30+突破红线',
    desc: 'DPD30+ ≥ 5%，触发资产质量红线，需立即启动客群排查与催收策略调整。',
    level: 'P0',
    cycle: '1D',
    groups: [[['逾期率DPD30+', '>=', '5', 'current']]],
    hitTimes: 1,
    cumulativeHit: 1440,
    receivers: ['admin', 'risk_manager'],
    channels: ['WECOM', 'EMAIL'],
  },
  {
    name: '【P0】支付通道DOWN+放款中断',
    desc: 'MoMo 通道 DOWN 且放款金额 < 1000，双重确认支付链路中断，影响全量放款。',
    level: 'P0',
    cycle: '15min',
    groups: [
      [
        ['MoMo通道状态', '=', 'DOWN', 'current'],
        ['T+0放款金额', '<', '1000', 'current'],
      ],
    ],
    hitTimes: 1,
    cumulativeHit: 15,
    receivers: ['admin', 'ops_team'],
    channels: ['WECOM', 'EMAIL', 'INNER_MSG'],
  },
  {
    name: '【P0】催收短信误发-账单结清异常',
    desc: '账单 = PAIDOFF 且交易总额 > 0，防止 finance_fee_amount 误赋值导致已结清客户收到催收短信。',
    level: 'P0',
    cycle: '15min',
    groups: [
      [
        ['账单状态', '=', 'PAIDOFF', 'current'],
        ['交易总额', '>', '0', 'current'],
      ],
    ],
    hitTimes: 1,
    cumulativeHit: 15,
    receivers: ['admin', 'ops_team'],
    channels: ['WECOM', 'EMAIL', 'INNER_MSG'],
  },
  {
    name: '【P0】Redis内存打满致服务超时',
    desc: 'Redis 内存 > 90%，离线跑批打满实例会让 LMS / risk-open-api 全部超时。对应 CDI 3.18 事件。',
    level: 'P0',
    cycle: '15min',
    groups: [[['Redis内存使用率', '>', '90', 'current']]],
    hitTimes: 1,
    cumulativeHit: 15,
    receivers: ['ops_team', 'dev_team'],
    channels: ['WECOM', 'EMAIL', 'INNER_MSG'],
  },
  {
    name: '【P0】标签计算任务FAILED',
    desc: 'Flink 标签计算任务 FAILED，下游标签全为 null，可能触发批量误发短信。',
    level: 'P0',
    cycle: '15min',
    groups: [[['标签计算任务状态', 'IN', 'FAILED,STOPPED', 'current']]],
    hitTimes: 1,
    cumulativeHit: 15,
    receivers: ['data_engineer', 'ops_team'],
    channels: ['WECOM', 'INNER_MSG'],
  },
  {
    name: '【P0】Doris BE节点离线',
    desc: 'BE 节点 OFFLINE / CRASHED，守护进程未拉起会导致查询大面积失败。',
    level: 'P0',
    cycle: '15min',
    groups: [[['BE节点状态', 'IN', 'OFFLINE,CRASHED', 'current']]],
    hitTimes: 1,
    cumulativeHit: 15,
    receivers: ['dev_team', 'ops_team'],
    channels: ['WECOM', 'EMAIL'],
  },
  {
    name: '【P0】数据同步链路BROKEN',
    desc: 'EVA 库到业务数仓同步 BROKEN，下游所有 T+1 指标都会停在旧数据上。',
    level: 'P0',
    cycle: '1H',
    groups: [[['数据同步链路状态', 'IN', 'BROKEN', 'current']]],
    hitTimes: 1,
    cumulativeHit: 60,
    receivers: ['data_engineer'],
    channels: ['WECOM', 'EMAIL'],
  },
  {
    name: '【P0】API错误率飙升',
    desc: '5xx 错误率 > 5%，服务大面积不可用。',
    level: 'P0',
    cycle: '15min',
    groups: [[['API错误率', '>', '5', 'current']]],
    hitTimes: 1,
    cumulativeHit: 15,
    receivers: ['dev_team', 'ops_team'],
    channels: ['WECOM', 'EMAIL', 'INNER_MSG'],
  },
  {
    name: '【P0】风控策略引擎异常',
    desc: '风控策略引擎状态 != RUNNING，所有授信决策可能受影响。',
    level: 'P0',
    cycle: '15min',
    groups: [[['风控策略执行状态', '!=', 'RUNNING', 'current']]],
    hitTimes: 1,
    cumulativeHit: 15,
    receivers: ['admin', 'risk_manager', 'dev_team'],
    channels: ['WECOM', 'EMAIL', 'INNER_MSG'],
  },
  {
    name: '【P0】名单数据同步失败',
    desc: '名单同步状态 FAILED / OUTDATED，黑白名单可能过期导致风控失效。',
    level: 'P0',
    cycle: '1H',
    groups: [[['名单数据同步状态', 'IN', 'OUTDATED,FAILED', 'current']]],
    hitTimes: 1,
    cumulativeHit: 15,
    receivers: ['risk_manager', 'data_engineer'],
    channels: ['WECOM', 'EMAIL', 'INNER_MSG'],
  },
  {
    name: '【P0】超额放款检测',
    desc: '超额放款笔数 > 50 笔[1日均]，授信额度被突破，疑似风控绕过。',
    level: 'P0',
    cycle: '1H',
    groups: [[['超额放款笔数', '>', '50', '1D_AVG']]],
    hitTimes: 1,
    cumulativeHit: 15,
    receivers: ['admin', 'risk_manager'],
    channels: ['WECOM', 'EMAIL', 'INNER_MSG'],
  },

  // ---------- P1：业务指标恶化 ----------
  {
    name: '【P1】放款金额下跌',
    desc: 'T+0 放款金额 < 5,000,000 元[7日均]，放款规模明显萎缩。',
    level: 'P1',
    cycle: '1H',
    groups: [[['T+0放款金额', '<', '5000000', '7D_AVG']]],
    hitTimes: 2,
    cumulativeHit: 30,
    receivers: ['ops_team', 'growth_team'],
    channels: ['WECOM', 'EMAIL'],
  },
  {
    name: '【P1】首次借款转化率下降',
    desc: '首贷申请转化率 < 30%[7日均]，新客转化链路存在堵点。',
    level: 'P1',
    cycle: '1H',
    groups: [[['首贷申请转化率', '<', '30', '7D_AVG']]],
    hitTimes: 2,
    cumulativeHit: 30,
    receivers: ['growth_team'],
    channels: ['WECOM'],
  },
  {
    name: '【P1】授信通过率异常',
    desc: '新客授信通过率 < 55%[7日均]，疑似模型误拒或策略收紧过度。',
    level: 'P1',
    cycle: '1H',
    groups: [[['新客授信通过率', '<', '55', '7D_AVG']]],
    hitTimes: 2,
    cumulativeHit: 30,
    receivers: ['risk_manager'],
    channels: ['WECOM', 'EMAIL'],
  },
  {
    name: '【P1】催收回收率下降',
    desc: '催收回收率 < 60%[7日均]，回收效率下降会直接推高坏账。',
    level: 'P1',
    cycle: '1D',
    groups: [[['催收回收率', '<', '60', '7D_AVG']]],
    hitTimes: 2,
    cumulativeHit: 1440,
    receivers: ['risk_manager', 'ops_team'],
    channels: ['WECOM', 'EMAIL'],
  },
  {
    name: '【P1】MoMo放款到账成功率下降',
    desc: 'MoMo 放款到账成功率 < 85%[7日均]，到账失败会引发客诉与重复放款。',
    level: 'P1',
    cycle: '1H',
    groups: [[['MoMo放款到账成功率', '<', '85', '7D_AVG']]],
    hitTimes: 2,
    cumulativeHit: 30,
    receivers: ['ops_team'],
    channels: ['WECOM', 'EMAIL'],
  },
  {
    name: '【P1】还款成功率+通道联合监控',
    desc: '还款成功率 < 90%[7日均] 且支付通道状态异常，还款链路受阻。',
    level: 'P1',
    cycle: '1H',
    groups: [
      [
        ['还款成功率', '<', '90', '7D_AVG'],
        ['支付通道状态', 'IN', 'DEGRADED,DOWN', 'current'],
      ],
    ],
    hitTimes: 2,
    cumulativeHit: 30,
    receivers: ['ops_team', 'dev_team'],
    channels: ['WECOM', 'INNER_MSG'],
  },
  {
    name: '【P1】数据源采集超时',
    desc: '数据源采集状态 IN MISSING,TIMEOUT，本批数据不可信，下游指标需要冻结解读。',
    level: 'P1',
    cycle: '1H',
    groups: [[['数据源采集状态', 'IN', 'MISSING,TIMEOUT', 'current']]],
    hitTimes: 1,
    cumulativeHit: 60,
    receivers: ['data_engineer'],
    channels: ['WECOM', 'INNER_MSG'],
  },
  {
    name: '【P1】放款笔数3小时为0',
    desc: 'T+0 放款笔数 ≤ 0[当前值]，放款链路可能整体停摆。',
    level: 'P1',
    cycle: '1H',
    groups: [[['T+0放款笔数', '<=', '0', 'current']]],
    hitTimes: 1,
    cumulativeHit: 180,
    receivers: ['ops_team', 'dev_team'],
    channels: ['WECOM', 'EMAIL'],
  },
  {
    name: '【P1】复贷率持续下降',
    desc: '复贷率 < 50%[7日均]，老客留存和复借意愿下降，需关注客群运营策略。',
    level: 'P1',
    cycle: '1D',
    groups: [[['复贷率', '<', '50', '7D_AVG']]],
    hitTimes: 2,
    cumulativeHit: 1440,
    receivers: ['growth_team'],
    channels: ['WECOM', 'EMAIL'],
  },
  {
    name: '【P1】MoMo交易成功率下降',
    desc: 'MoMo 交易成功率 < 90%[1日均]，影响还款与放款体验。',
    level: 'P1',
    cycle: '1H',
    groups: [[['MoMo交易成功率', '<', '90', '1D_AVG']]],
    hitTimes: 2,
    cumulativeHit: 30,
    receivers: ['ops_team'],
    channels: ['WECOM', 'EMAIL'],
  },
  {
    name: '【P1】白名单通过率下降',
    desc: '白名单通过率 < 80%[7日均]，白名单人群质量或名单数据可能有问题。',
    level: 'P1',
    cycle: '1D',
    groups: [[['白名单通过率', '<', '80', '7D_AVG']]],
    hitTimes: 2,
    cumulativeHit: 1440,
    receivers: ['risk_manager'],
    channels: ['WECOM', 'EMAIL'],
  },
  {
    name: '【P1】额度配置成功率下降',
    desc: '额度配置成功率 < 90%[1日均]，大量用户未拿到正确额度。',
    level: 'P1',
    cycle: '1H',
    groups: [[['额度配置成功率', '<', '90', '1D_AVG']]],
    hitTimes: 2,
    cumulativeHit: 30,
    receivers: ['risk_engineer', 'ops_team'],
    channels: ['WECOM', 'EMAIL'],
  },
  {
    name: '【P1】额度离散度异常',
    desc: '额度离散度 = TOO_UNIFORM / TOO_HIGH，批量用户被赋予相同或异常高额度。',
    level: 'P1',
    cycle: '1D',
    groups: [[['额度离散度异常标记', 'IN', 'TOO_UNIFORM,TOO_HIGH', 'current']]],
    hitTimes: 1,
    cumulativeHit: 1440,
    receivers: ['risk_manager'],
    channels: ['WECOM', 'EMAIL'],
  },
  {
    name: '【P1】模型PSI异常偏移',
    desc: 'PSI > 0.25[7日均]，模型打分分布显著偏移，需排查入模特征或人群变化。',
    level: 'P1',
    cycle: '1D',
    groups: [[['模型PSI值', '>', '0.25', '7D_AVG']]],
    hitTimes: 2,
    cumulativeHit: 1440,
    receivers: ['risk_modeler'],
    channels: ['WECOM', 'EMAIL'],
  },
  {
    name: '【P1】模型特征缺失率上升',
    desc: '特征缺失率 > 5%[7日均]，入模数据质量下降影响模型准确性。',
    level: 'P1',
    cycle: '1D',
    groups: [[['模型特征缺失率', '>', '5', '7D_AVG']]],
    hitTimes: 2,
    cumulativeHit: 1440,
    receivers: ['risk_modeler'],
    channels: ['WECOM', 'INNER_MSG'],
  },
  {
    name: '【P1】A/B实验分流异常',
    desc: '分流偏差 > 10%[7日均]，实验组和对照组流量分配失衡。',
    level: 'P1',
    cycle: '1D',
    groups: [[['模型A/B分流比例', '>', '10', '7D_AVG']]],
    hitTimes: 2,
    cumulativeHit: 1440,
    receivers: ['risk_modeler', 'dev_team'],
    channels: ['WECOM'],
  },
  {
    name: '【P1】Pod频繁重启',
    desc: 'Pod 重启次数 > 5[1日均]，服务不稳定，需排查内存泄漏或 OOM。',
    level: 'P1',
    cycle: '1H',
    groups: [[['K8s Pod重启次数', '>', '5', '1D_AVG']]],
    hitTimes: 2,
    cumulativeHit: 30,
    receivers: ['dev_team', 'ops_team'],
    channels: ['WECOM', 'INNER_MSG'],
  },
  {
    name: '【P1】数据库连接池高水位',
    desc: '连接池使用率 > 85%[当前值]，可能导致连接超时。',
    level: 'P1',
    cycle: '15min',
    groups: [[['数据库连接池使用率', '>', '85', 'current']]],
    hitTimes: 2,
    cumulativeHit: 15,
    receivers: ['dev_team'],
    channels: ['WECOM', 'INNER_MSG'],
  },
  {
    name: '【P1】API响应时间劣化',
    desc: 'API 平均响应时间 > 500ms[1日均]，用户体验明显受损。',
    level: 'P1',
    cycle: '1H',
    groups: [[['API平均响应时间', '>', '500', '1D_AVG']]],
    hitTimes: 2,
    cumulativeHit: 30,
    receivers: ['dev_team'],
    channels: ['INNER_MSG'],
  },
  {
    name: '【P1】短信发送量异常飙升',
    desc: '短信日发送量 > 30,000 条[1日均]，疑似重复触达或死循环发送。',
    level: 'P1',
    cycle: '1D',
    groups: [[['短信日发送量', '>', '30000', '1D_AVG']]],
    hitTimes: 1,
    cumulativeHit: 1440,
    receivers: ['ops_team', 'growth_team'],
    channels: ['WECOM', 'EMAIL'],
  },

  // ---------- P2 / P3：观察与提示 ----------
  {
    name: '【P2】模型推理耗时上升',
    desc: '推理耗时 > 200ms[1日均]，可能影响用户体验和系统吞吐。',
    level: 'P2',
    cycle: '1H',
    groups: [[['模型推理耗时', '>', '200', '1D_AVG']]],
    hitTimes: 3,
    cumulativeHit: 60,
    receivers: ['dev_team', 'risk_modeler'],
    channels: ['INNER_MSG'],
  },
  {
    name: '【P2】客户触达率下降',
    desc: '触达成功率 < 75%[7日均]，短信 / USSD 通道可能异常。',
    level: 'P2',
    cycle: '1D',
    groups: [[['客户触达成功率', '<', '75', '7D_AVG']]],
    hitTimes: 2,
    cumulativeHit: 1440,
    receivers: ['ops_team'],
    channels: ['INNER_MSG'],
  },
  {
    name: '【P2】客诉率上升',
    desc: '客诉率 > 3‰[7日均]，需排查是否与催收、扣款或到账延迟相关。',
    level: 'P2',
    cycle: '1D',
    groups: [[['客诉率', '>', '3', '7D_AVG']]],
    hitTimes: 2,
    cumulativeHit: 1440,
    receivers: ['ops_team', 'growth_team'],
    channels: ['INNER_MSG'],
  },
  {
    name: '【P2】黑名单命中率异常波动',
    desc: '黑名单命中率 > 15%[7日均]，申请人群质量下降或名单数据过期。',
    level: 'P2',
    cycle: '1D',
    groups: [[['黑名单命中率', '>', '15', '7D_AVG']]],
    hitTimes: 2,
    cumulativeHit: 1440,
    receivers: ['risk_manager'],
    channels: ['INNER_MSG'],
  },
  {
    name: '【P3】额度使用率观察',
    desc: '额度使用率 > 85%[7日均]，授信额度接近用满，需评估是否补充授信。',
    level: 'P3',
    cycle: '1D',
    groups: [[['额度使用率', '>', '85', '7D_AVG']]],
    hitTimes: 3,
    cumulativeHit: 1440,
    receivers: ['risk_manager'],
    channels: ['INNER_MSG'],
  },
  {
    name: '【P3】资金沉淀余额观察',
    desc: '资金沉淀余额 > 4 亿[7日均]，沉淀资金成本上升，需评估投放节奏。',
    level: 'P3',
    cycle: '1D',
    groups: [[['资金沉淀余额', '>', '400000000', '7D_AVG']]],
    hitTimes: 3,
    cumulativeHit: 1440,
    receivers: ['finance_team'],
    channels: ['INNER_MSG'],
  },
];

function toConditions(
  project: string,
  groups: RuleSeed['groups'],
): RuleCondition[][] {
  return groups.map((group) =>
    group.map(([name, op, threshold, window]) => {
      const indicator = indicatorByName(name, project);
      return { indicatorId: indicator.id, indicatorName: indicator.name, op, threshold, window };
    }),
  );
}

let ruleSeq = 0;
export const rules: Rule[] = RULE_SEED.map((seed) => {
  const project = seed.project ?? 'MTN-Uganda';
  const id = ++ruleSeq;
  return {
    id,
    name: seed.name,
    desc: seed.desc,
    project,
    level: seed.level,
    cycle: seed.cycle,
    groups: toConditions(project, seed.groups),
    hitTimes: seed.hitTimes,
    cumulativeHit: seed.cumulativeHit,
    receivers: seed.receivers,
    channels: seed.channels,
    silence: seed.silence ?? 0,
    enabled: seed.enabled ?? true,
    lastTriggerAt: null,
    updatedAt: agoDays((id % 12) + 1),
  };
});

/** Ghana 的三条规则复用同一套阈值语义，单独补出来，免得切项目后规则页是空的。 */
rules.push(
  {
    id: ++ruleSeq,
    name: '【P0】新客opt-in注册成功率-数据源异常',
    desc: 'Ghana 站点同口径规则：注册成功率 < 90 且数据源采集异常。',
    project: 'MTN-Ghana',
    level: 'P0',
    cycle: '15min',
    groups: toConditions('MTN-Ghana', [
      [
        ['新客opt-in注册成功率', '<', '90', '7D_AVG'],
        ['数据源采集状态', 'IN', 'MISSING,TIMEOUT', 'current'],
      ],
    ]),
    hitTimes: 1,
    cumulativeHit: 15,
    receivers: ['zhangsan'],
    channels: ['WECOM', 'EMAIL'],
    silence: 0,
    enabled: true,
    lastTriggerAt: null,
    updatedAt: agoDays(3),
  },
  {
    id: ++ruleSeq,
    name: '【P0】逾期率DPD30+突破红线',
    desc: 'Ghana 站点资产质量红线，DPD30+ ≥ 5%。',
    project: 'MTN-Ghana',
    level: 'P0',
    cycle: '1D',
    groups: toConditions('MTN-Ghana', [[['逾期率DPD30+', '>=', '5', 'current']]]),
    hitTimes: 1,
    cumulativeHit: 1440,
    receivers: ['admin'],
    channels: ['WECOM'],
    silence: 0,
    enabled: true,
    lastTriggerAt: null,
    updatedAt: agoDays(6),
  },
  {
    id: ++ruleSeq,
    name: '【P0】支付通道DOWN+放款中断',
    desc: 'Ghana 站点支付链路双重确认，通道 DOWN 且放款金额 < 1000。',
    project: 'MTN-Ghana',
    level: 'P0',
    cycle: '15min',
    groups: toConditions('MTN-Ghana', [
      [
        ['MoMo通道状态', '=', 'DOWN', 'current'],
        ['T+0放款金额', '<', '1000', 'current'],
      ],
    ]),
    hitTimes: 1,
    cumulativeHit: 15,
    receivers: ['ops_team'],
    channels: ['WECOM', 'INNER_MSG'],
    silence: 30,
    enabled: true,
    lastTriggerAt: null,
    updatedAt: agoDays(2),
  },
  {
    id: ++ruleSeq,
    name: '【P1】还款成功率下降',
    desc: 'Ghana 还款成功率 < 95%[7日均]。',
    project: 'MTN-Ghana',
    level: 'P1',
    cycle: '1H',
    groups: toConditions('MTN-Ghana', [[['还款成功率', '<', '95', '7D_AVG']]]),
    hitTimes: 2,
    cumulativeHit: 30,
    receivers: ['ops_team'],
    channels: ['WECOM'],
    silence: 0,
    enabled: true,
    lastTriggerAt: null,
    updatedAt: agoDays(4),
  },
  {
    id: ++ruleSeq,
    name: '【P1】MoMo交易成功率下降',
    desc: 'Ghana MoMo 交易成功率 < 90%[1日均]。',
    project: 'MTN-Ghana',
    level: 'P1',
    cycle: '1H',
    groups: toConditions('MTN-Ghana', [[['MoMo通道状态', 'IN', 'DEGRADED,DOWN', 'current']]]),
    hitTimes: 2,
    cumulativeHit: 30,
    receivers: ['ops_team', 'dev_team'],
    channels: ['WECOM', 'INNER_MSG'],
    silence: 0,
    enabled: false,
    lastTriggerAt: null,
    updatedAt: agoDays(11),
  },
  {
    id: ++ruleSeq,
    name: '【P2】日活用户数下降',
    desc: 'Ghana 日活用户数 < 150,000[7日均]，用户活跃度下滑。',
    project: 'MTN-Ghana',
    level: 'P2',
    cycle: '1D',
    groups: toConditions('MTN-Ghana', [[['日活用户数', '<', '150000', '7D_AVG']]]),
    hitTimes: 3,
    cumulativeHit: 1440,
    receivers: ['growth_team'],
    channels: ['INNER_MSG'],
    silence: 0,
    enabled: true,
    lastTriggerAt: null,
    updatedAt: agoDays(8),
  },
);

/* ---------------- 回填指标的「关联告警」条数 ---------------- */
for (const rule of rules) {
  if (!rule.enabled) continue;
  for (const group of rule.groups) {
    for (const condition of group) {
      const indicator = indicators.find((item) => item.id === condition.indicatorId);
      if (indicator) indicator.ruleCount += 1;
    }
  }
}

/* ============================================================ 告警事件 */

interface AlertSeed {
  ruleName: string;
  project?: string;
  summary: string;
  status: AlertEvent['status'];
  dataDate: string;
  hitCount: number;
  firstSeenMinutesAgo: number;
  lastSeenMinutesAgo: number;
  resolvedBy?: string;
  resolution?: string;
  resolvedMinutesAgo?: number;
  mutedForMinutes?: number;
  aiAnalyzed?: boolean;
}

const ALERT_SEED: AlertSeed[] = [
  {
    ruleName: '【P0】新客opt-in注册成功率-数据源异常',
    summary:
      '新客 opt-in 注册成功率降至 12.3%，数据源采集状态 = MISSING，疑似 mfs_lending_api_v101_vw 视图采集异常，影响 6,041 人注册转化',
    status: 'ACTIVE',
    dataDate: '2026-08-09',
    hitCount: 1,
    firstSeenMinutesAgo: 38,
    lastSeenMinutesAgo: 12,
    aiAnalyzed: false,
  },
  {
    ruleName: '【P0】逾期率DPD30+突破红线',
    summary: '逾期率 DPD30+ 达到 6.8%，突破 5% 风险红线，建议立即排查新增逾期客群特征',
    status: 'ACTIVE',
    dataDate: '2026-08-10',
    hitCount: 1,
    firstSeenMinutesAgo: 96,
    lastSeenMinutesAgo: 96,
    aiAnalyzed: true,
  },
  {
    ruleName: '【P0】支付通道DOWN+放款中断',
    summary: 'MoMo 通道状态 = DOWN 且 T+0 放款金额 = 0，支付链路中断，全量放款阻塞',
    status: 'ACTIVE',
    dataDate: '2026-08-10',
    hitCount: 3,
    firstSeenMinutesAgo: 214,
    lastSeenMinutesAgo: 8,
    aiAnalyzed: false,
  },
  {
    ruleName: '【P0】Redis内存打满致服务超时',
    summary:
      'Redis 内存使用率飙升至 98%：DE 离线跑批产生 420 万条数据，SADD 45/s、HINCRBY 170/s，Redis 打满导致 LMS / risk-open-api 全部超时（CDI 3.18 事件）',
    status: 'ACTIVE',
    dataDate: '2026-08-11',
    hitCount: 2,
    firstSeenMinutesAgo: 152,
    lastSeenMinutesAgo: 45,
    aiAnalyzed: false,
  },
  {
    ruleName: '【P0】标签计算任务FAILED',
    summary: 'Flink 标签计算任务 FAILED，下游标签全为 null，短信触达人群可能整批失效',
    status: 'ACTIVE',
    dataDate: '2026-08-11',
    hitCount: 1,
    firstSeenMinutesAgo: 62,
    lastSeenMinutesAgo: 62,
    aiAnalyzed: false,
  },
  {
    ruleName: '【P0】API错误率飙升',
    summary: 'API 5xx 错误率升至 7.4%，LMS 放款接口大面积报错',
    status: 'ACTIVE',
    dataDate: '2026-08-11',
    hitCount: 4,
    firstSeenMinutesAgo: 130,
    lastSeenMinutesAgo: 16,
    aiAnalyzed: true,
  },
  {
    ruleName: '【P1】授信通过率异常',
    summary: '新客授信通过率降至 48.2%[7日均]，低于 55% 阈值，疑似模型误拒',
    status: 'ACTIVE',
    dataDate: '2026-08-10',
    hitCount: 2,
    firstSeenMinutesAgo: 420,
    lastSeenMinutesAgo: 180,
    aiAnalyzed: false,
  },
  {
    ruleName: '【P1】MoMo放款到账成功率下降',
    summary: 'MoMo 放款到账成功率降至 79.6%[7日均]，低于 85% 阈值，到账失败可能引发重复放款',
    status: 'ACTIVE',
    dataDate: '2026-08-10',
    hitCount: 3,
    firstSeenMinutesAgo: 300,
    lastSeenMinutesAgo: 55,
    aiAnalyzed: false,
  },
  {
    ruleName: '【P1】数据源采集超时',
    summary: '数据源采集状态 = TIMEOUT，本批 T+1 数据不可信，下游指标需冻结解读',
    status: 'ACTIVE',
    dataDate: '2026-08-11',
    hitCount: 1,
    firstSeenMinutesAgo: 74,
    lastSeenMinutesAgo: 74,
    aiAnalyzed: false,
  },
  {
    ruleName: '【P1】催收回收率下降',
    summary: '催收回收率降至 57.3%[7日均]，低于 60% 阈值，回收效率下降将推高坏账',
    status: 'ACTIVE',
    dataDate: '2026-08-09',
    hitCount: 2,
    firstSeenMinutesAgo: 1500,
    lastSeenMinutesAgo: 700,
    aiAnalyzed: false,
  },
  {
    ruleName: '【P1】额度配置成功率下降',
    summary: '额度配置成功率降至 86.1%[1日均]，约 1.2 万用户未拿到正确额度',
    status: 'ACTIVE',
    dataDate: '2026-08-10',
    hitCount: 2,
    firstSeenMinutesAgo: 260,
    lastSeenMinutesAgo: 120,
    aiAnalyzed: false,
  },
  {
    ruleName: '【P2】模型推理耗时上升',
    summary: '模型推理耗时升至 236ms[1日均]，高于 200ms 阈值',
    status: 'ACTIVE',
    dataDate: '2026-08-10',
    hitCount: 3,
    firstSeenMinutesAgo: 900,
    lastSeenMinutesAgo: 240,
    aiAnalyzed: false,
  },
  {
    ruleName: '【P2】客诉率上升',
    summary: '客诉率升至 3.4‰[7日均]，主要集中在校准扣款与到账延迟',
    status: 'ACTIVE',
    dataDate: '2026-08-08',
    hitCount: 2,
    firstSeenMinutesAgo: 2400,
    lastSeenMinutesAgo: 1200,
    aiAnalyzed: false,
  },
  {
    ruleName: '【P3】额度使用率观察',
    summary: '额度使用率升至 87.2%[7日均]，授信额度接近用满',
    status: 'ACTIVE',
    dataDate: '2026-08-10',
    hitCount: 3,
    firstSeenMinutesAgo: 1800,
    lastSeenMinutesAgo: 600,
    aiAnalyzed: false,
  },
  // ---------- 已关闭：带完整处置记录，是「详情 / 复盘」这类页面的素材 ----------
  {
    ruleName: '【P0】催收短信误发-账单结清异常',
    summary:
      '账单状态 = PAIDOFF 且交易总额 > 0，疑似 finance_fee_amount 误赋值，导致已结清客户收到催收短信',
    status: 'CLOSED',
    dataDate: '2026-06-17',
    hitCount: 1,
    firstSeenMinutesAgo: 86400,
    lastSeenMinutesAgo: 86200,
    resolvedBy: 'admin',
    resolution: '已确认：bill 表 finance_fee_amount 误赋值，已刷数修复并增加 PAIDOFF 状态过滤',
    resolvedMinutesAgo: 86100,
    aiAnalyzed: true,
  },
  {
    ruleName: '【P0】Doris BE节点离线',
    summary: 'Doris BE 节点 OFFLINE，守护进程未拉起，查询失败率一度达到 31%',
    status: 'CLOSED',
    dataDate: '2026-07-28',
    hitCount: 2,
    firstSeenMinutesAgo: 36000,
    lastSeenMinutesAgo: 35900,
    resolvedBy: 'dev_team',
    resolution: '已拉起守护进程并补充 systemd 自愈配置，观察 24 小时无复现',
    resolvedMinutesAgo: 35800,
    aiAnalyzed: false,
  },
  {
    ruleName: '【P1】Pod频繁重启',
    summary: 'risk-open-api Pod 重启次数 8 次[1日均]，疑似内存泄漏 OOM',
    status: 'CLOSED',
    dataDate: '2026-08-02',
    hitCount: 3,
    firstSeenMinutesAgo: 20000,
    lastSeenMinutesAgo: 19800,
    resolvedBy: 'dev_team',
    resolution: '定位为标签缓存未释放，已修复并调高 memory limit 至 4Gi',
    resolvedMinutesAgo: 19700,
    aiAnalyzed: false,
  },
  {
    ruleName: '【P1】复贷率持续下降',
    summary: '复贷率降至 47.8%[7日均]，老客复借意愿下降',
    status: 'CLOSED',
    dataDate: '2026-07-19',
    hitCount: 2,
    firstSeenMinutesAgo: 50000,
    lastSeenMinutesAgo: 49800,
    resolvedBy: 'growth_team',
    resolution: '已上线老客提额触达活动，复贷率回到 52%',
    resolvedMinutesAgo: 49700,
    aiAnalyzed: false,
  },
  // ---------- 已屏蔽 ----------
  {
    ruleName: '【P2】客户触达率下降',
    summary: '触达成功率降至 72.4%[7日均]，USSD 通道夜间维护窗口内波动',
    status: 'MUTED',
    dataDate: '2026-08-11',
    hitCount: 2,
    firstSeenMinutesAgo: 500,
    lastSeenMinutesAgo: 200,
    mutedForMinutes: 720,
    aiAnalyzed: false,
  },
  {
    ruleName: '【P2】黑名单命中率异常波动',
    summary: '黑名单命中率升至 16.8%[7日均]，名单数据同步后人群质量波动',
    status: 'MUTED',
    dataDate: '2026-08-10',
    hitCount: 2,
    firstSeenMinutesAgo: 1200,
    lastSeenMinutesAgo: 900,
    mutedForMinutes: 1440,
    aiAnalyzed: false,
  },
  {
    ruleName: '【P3】资金沉淀余额观察',
    summary: '资金沉淀余额升至 4.12 亿[7日均]，沉淀资金成本上升',
    status: 'MUTED',
    dataDate: '2026-08-09',
    hitCount: 3,
    firstSeenMinutesAgo: 3000,
    lastSeenMinutesAgo: 1500,
    mutedForMinutes: 4320,
    aiAnalyzed: false,
  },
  // ---------- Ghana ----------
  {
    ruleName: '【P0】支付通道DOWN+放款中断',
    project: 'MTN-Ghana',
    summary: 'Ghana MoMo 通道状态 = DOWN 且 T+0 放款金额 = 0，放款链路中断',
    status: 'ACTIVE',
    dataDate: '2026-08-11',
    hitCount: 2,
    firstSeenMinutesAgo: 88,
    lastSeenMinutesAgo: 20,
    aiAnalyzed: false,
  },
  {
    ruleName: '【P1】还款成功率下降',
    project: 'MTN-Ghana',
    summary: 'Ghana 还款成功率降至 93.1%[7日均]，低于 95% 阈值',
    status: 'ACTIVE',
    dataDate: '2026-08-10',
    hitCount: 2,
    firstSeenMinutesAgo: 640,
    lastSeenMinutesAgo: 320,
    aiAnalyzed: false,
  },
  {
    ruleName: '【P2】日活用户数下降',
    project: 'MTN-Ghana',
    summary: 'Ghana 日活用户数降至 142,000[7日均]，低于 15 万阈值',
    status: 'ACTIVE',
    dataDate: '2026-08-09',
    hitCount: 3,
    firstSeenMinutesAgo: 2600,
    lastSeenMinutesAgo: 1300,
    aiAnalyzed: false,
  },
  {
    ruleName: '【P0】逾期率DPD30+突破红线',
    project: 'MTN-Ghana',
    summary: 'Ghana 逾期率 DPD30+ 达到 5.4%，突破 5% 风险红线',
    status: 'CLOSED',
    dataDate: '2026-07-30',
    hitCount: 1,
    firstSeenMinutesAgo: 30000,
    lastSeenMinutesAgo: 30000,
    resolvedBy: 'admin',
    resolution: '已冻结当期高风险渠道进件，DPD30+ 回落至 4.6%',
    resolvedMinutesAgo: 29000,
    aiAnalyzed: false,
  },
];

let alertSeq = 100;

/**
 * 事件 id 从 #101 起编（原型里遗留的编号从 #102 开始，保持连续性）。
 * 规则名 → 规则对象在这里查一次，保证事件的 level / ruleId 永远和规则一致，
 * 不会出现「规则改成 P1 了但历史事件还写着 P0」。
 */
export const alerts: AlertEvent[] = ALERT_SEED.map((seed) => {
  const project = seed.project ?? 'MTN-Uganda';
  const rule = rules.find((item) => item.name === seed.ruleName && item.project === project);
  if (!rule) throw new Error(`mock 规则种子里没有「${seed.ruleName}」@${project}`);
  const lastSeenAt = agoMinutes(seed.lastSeenMinutesAgo);
  return {
    id: ++alertSeq,
    ruleId: rule.id,
    ruleName: rule.name,
    level: rule.level,
    project,
    summary: seed.summary,
    status: seed.status,
    hitCount: seed.hitCount,
    dataDate: seed.dataDate,
    firstSeenAt: agoMinutes(seed.firstSeenMinutesAgo),
    lastSeenAt,
    resolvedBy: seed.resolvedBy ?? null,
    resolution: seed.resolution ?? null,
    resolvedAt: seed.resolvedMinutesAgo ? agoMinutes(seed.resolvedMinutesAgo) : null,
    mutedUntil: seed.mutedForMinutes ? agoMinutes(seed.mutedForMinutes - seed.lastSeenMinutesAgo) : null,
    aiAnalyzed: seed.aiAnalyzed ?? false,
  };
});

/** 规则的最后触发时间从事件里反推，避免两处各写一份时间。 */
for (const alert of alerts) {
  const rule = rules.find((item) => item.id === alert.ruleId);
  if (!rule) continue;
  if (!rule.lastTriggerAt || Date.parse(alert.lastSeenAt) > Date.parse(rule.lastTriggerAt)) {
    rule.lastTriggerAt = alert.lastSeenAt;
  }
}

/* ============================================================ 核心指标监控 */

/**
 * 监控面板不单独存一份数据 —— 它完全由「启用规则 + 活动告警」推导。
 *
 * 之所以这么设计：v10 原型里监控卡片的「活动告警 N」是写死的常量，
 * 于是它和告警列表的条数永远对不上（改了一边忘了另一边）。
 * 推导出来的话，只要两边的种子数据一致，页面就一致。
 */
export function buildMonitor(project: string): MonitorPayload {
  const projectRules = rules.filter((rule) => rule.project === project && rule.enabled);
  const projectAlerts = alerts.filter((alert) => alert.project === project);

  const cards = projectRules.map((rule) => {
    const active = projectAlerts.filter(
      (alert) => alert.ruleId === rule.id && alert.status === 'ACTIVE',
    );
    const relatedIndicators = [
      ...new Set(
        rule.groups.flatMap((group) => group.map((condition) => condition.indicatorName)),
      ),
    ];
    const lastTrigger = active
      .map((alert) => alert.lastSeenAt)
      .sort((a, b) => Date.parse(b) - Date.parse(a))[0];
    return {
      ruleId: rule.id,
      ruleName: rule.name,
      level: rule.level,
      project: rule.project,
      cycle: rule.cycle,
      relatedIndicators,
      conditionText: formatConditionGroups(rule.groups),
      firing: active.length > 0,
      activeCount: active.length,
      lastTriggerAt: lastTrigger ?? rule.lastTriggerAt,
      // 显式收窄成 Tone：对象字面量里的三元会被推成 string，
      // 而 MonitorCard.tone 是联合类型，不收窄就没法赋值。
      tone: (active.length > 0 ? 'err' : 'ok') as Tone,
    };
  });

  // 排序：先按级别，再按「触发中」优先，最后按最近触发时间倒序。
  const levelRank = { P0: 0, P1: 1, P2: 2, P3: 3 };
  cards.sort((a, b) => {
    if (levelRank[a.level] !== levelRank[b.level]) return levelRank[a.level] - levelRank[b.level];
    if (a.firing !== b.firing) return a.firing ? -1 : 1;
    return Date.parse(b.lastTriggerAt ?? '0') - Date.parse(a.lastTriggerAt ?? '0');
  });

  const summary = (['P0', 'P1', 'P2', 'P3'] as const).map((level) => ({
    level,
    label: level,
    activeCount: projectAlerts.filter(
      (alert) => alert.level === level && alert.status === 'ACTIVE',
    ).length,
  }));

  return { summary, cards, enabledRuleCount: projectRules.length };
}



/* ============================================================ 指标详情 */

/**
 * 近 7 天序列：以 baseValue 为锚，按指标 id 做稳定抖动。
 * 状态型指标（NUMERIC 以外的）没有连续值，序列按「1 = 正常、0 = 异常」编码，
 * 详情页会把这条序列画成状态带而不是折线。
 */
export function buildIndicatorDetail(id: number): IndicatorDetail | null {
  const indicator = indicators.find((item) => item.id === id);
  if (!indicator) return null;

  const random = seeded(id * 7919);
  const numericBase = typeof indicator.baseValue === 'number' ? indicator.baseValue : 1;
  const amplitude = indicator.unit === '%' ? 0.12 : 0.18;

  const series = Array.from({ length: 7 }, (_, index) => {
    const dayOffset = 6 - index;
    const drift = 1 + (random() - 0.5) * amplitude;
    return {
      at: new Date(now() - dayOffset * DAY).toISOString().slice(0, 10),
      value: Number((numericBase * drift).toFixed(indicator.unit === '%' ? 2 : 0)),
    };
  });

  const relatedRules = rules.filter((rule) =>
    rule.groups.some((group) =>
      group.some((condition) => condition.indicatorId === indicator.id),
    ),
  );

  return {
    ...indicator,
    series,
    ruleIds: relatedRules.map((rule) => rule.id),
    sqlText: (SQL_BODIES.default ?? '')
      .replace('{{table}}', indicator.table)
      .replace('{{project}}', indicator.project),
    lineage: {
      upstream: [
        `ods.${indicator.table.replace(/_vw$/, '')}_di`,
        'ods.eva_channel_event_di',
      ],
      downstream: [
        ...new Set(relatedRules.map((rule) => rule.name)),
        'app.datahub_monitor_dashboard',
      ],
    },
    lastCheck: {
      at: agoMinutes(30 + (id % 40)),
      ok: indicator.status === 'ONLINE',
      note:
        indicator.status === 'ONLINE'
          ? `连通正常，最新分区 ${new Date(now() - DAY).toISOString().slice(0, 10)} 已有数据`
          : '最近一次自检失败：视图无最新分区，请检查上游调度',
    },
  };
}

/* ============================================================ AI 归因分析 */

const DIMENSION_LIBRARY: Record<string, string[]> = {
  funnel: ['进件渠道', '机型', '地区', '运营商', '新老客'],
  payment: ['通道', '运营商', '交易类型', '金额分段'],
  risk: ['客群分层', '额度分段', '进件渠道', '账龄'],
  model: ['模型版本', '特征组', '实验分组', '人群分层'],
  service: ['服务实例', '机房', '接口', '上游依赖'],
  data: ['采集任务', '源表', '分区', '调度窗口'],
};

/** 按指标所属团队把告警归类到一条「链路」，用来选维度库和链路节点。 */
function classify(rule: Rule): keyof typeof DIMENSION_LIBRARY {
  const names = rule.groups.flatMap((group) => group.map((c) => c.indicatorName)).join(' ');
  if (/Redis|API|Pod|连接池/.test(names)) return 'service';
  if (/数据源|数据同步|标签计算|BE节点/.test(names)) return 'data';
  if (/模型|PSI|A\/B/.test(names)) return 'model';
  if (/MoMo|支付|放款|账单/.test(names)) return 'payment';
  if (/逾期|催收|黑名单|白名单|额度|风控/.test(names)) return 'risk';
  return 'funnel';
}

const LINK_LIBRARY: Record<string, string[]> = {
  funnel: ['进件网关', 'mfs_lending_api', '注册服务', '数据源采集', '宽表 mfs_lending_api_v101_vw', '监控指标'],
  payment: ['LMS 放款服务', '支付网关 adapter', 'MoMo 通道', '回调通知', '放款宽表 disbursement_vw', '监控指标'],
  risk: ['进件网关', '风控决策引擎', '名单服务', '额度服务', 'credit_decision_vw', '监控指标'],
  model: ['特征平台', '模型推理服务', '决策引擎', '模型监控宽表 model_monitor_vw', '监控指标'],
  service: ['网关', '应用实例', 'Redis / DB 依赖', '指标采集 agent', '监控指标'],
  data: ['源库 EVA', '同步任务', '数仓 ODS', '宽表加工', '监控指标'],
};

export function buildAiAnalysis(alertId: number): AiAnalysis | null {
  const alert = alerts.find((item) => item.id === alertId);
  if (!alert) return null;
  const rule = rules.find((item) => item.id === alert.ruleId);
  if (!rule) return null;

  const kind = classify(rule);
  const random = seeded(alertId * 104_729);
  const dimensionNames = DIMENSION_LIBRARY[kind];
  const linkNodes = LINK_LIBRARY[kind];

  // 维度下钻：异常集中度递减，第一维通常就是「元凶」，符合真实归因的观察顺序。
  const dimensions: AiDimensionRow[] = dimensionNames.flatMap((dimension) =>
    Array.from({ length: dimension === dimensionNames[0] ? 4 : 2 }, (_, index) => {
      const total = Math.round(800 + random() * 42_000);
      const ratio = Math.max(0.02, 0.46 / (index + 1) - random() * 0.05);
      const anomalies = Math.round(total * ratio);
      return {
        dimension,
        value: `${dimension}-${String.fromCharCode(65 + index)}${index + 1}`,
        total,
        anomalies,
        ratio: Number(ratio.toFixed(4)),
        note:
          index === 0
            ? '异常占比显著高于大盘，是本次告警的主要贡献方'
            : index === 1
              ? '异常占比略高于大盘，属于溢出影响'
              : '占比与大盘持平，可排除',
      };
    }),
  );

  const link: AiLinkStep[] = linkNodes.map((node, index) => {
    const isLast = index === linkNodes.length - 1;
    const isSource = index === linkNodes.length - 3;
    return {
      order: index + 1,
      node,
      status: isLast ? 'err' : isSource ? 'warn' : 'ok',
      note: isLast
        ? `该节点输出 ${alert.summary.slice(0, 34)}…，与告警条件吻合`
        : isSource
          ? '该节点指标在告警窗口内首次出现偏离，时间戳早于下游'
          : '该节点指标在窗口内保持基线水平',
      at: agoMinutes(alert.hitCount * 12 + (linkNodes.length - index) * 7),
    };
  });

  const baseline: AiBaselineRow[] = [
    { metric: '告警指标当前值', current: 12.3, baseline: 98.5, delta: -0.875, unit: '%', verdict: 'err' },
    { metric: '同口径上周均值', current: 12.3, baseline: 97.9, delta: -0.874, unit: '%', verdict: 'err' },
    { metric: '同口径上月均值', current: 12.3, baseline: 98.2, delta: -0.875, unit: '%', verdict: 'err' },
    { metric: '同期 Ghana 站点', current: 12.3, baseline: 96.1, delta: -0.872, unit: '%', verdict: 'err' },
    { metric: '上游数据源完整度', current: 41.2, baseline: 99.6, delta: -0.586, unit: '%', verdict: 'warn' },
    { metric: '下游影响人数', current: 6_041, baseline: 0, delta: 1, unit: '人', verdict: 'warn' },
  ];

  const conclusion: AiConclusion = {
    severity: rule.level,
    title: primaryCause(kind, alert.summary),
    summary: `从维度下钻看，异常集中在「${dimensions[0].value}」（占比 ${(dimensions[0].ratio * 100).toFixed(1)}%）；链路诊断显示最早偏离发生在「${link[link.length - 3]?.node ?? link[0].node}」，早于下游告警约 ${alert.hitCount * 12} 分钟。综合判断为上游链路故障向下游传导，而非指标口径或统计口径变化。`,
    actions: [
      `立即核查「${link[link.length - 3]?.node ?? link[0].node}」的健康状态与最近变更记录`,
      `对该节点做单点回放，确认偏离起点是否与变更时间吻合`,
      `若确认故障，先冻结下游受影响的报表与推送，避免错误数据外发`,
      `恢复后按 F 值重新计算基线，并复核本次受影响的 ${link.length} 个链路节点`,
    ],
    confidence: Number((0.72 + random() * 0.2).toFixed(2)),
    owner: rule.receivers[0] ?? 'ops_team',
  };

  return {
    alertId: alert.id,
    generatedAt: agoMinutes(6 + Math.round(random() * 40)),
    model: 'datahub-attribution-v2',
    dimensions,
    link,
    baseline,
    conclusion,
    auditLog: [
      { at: agoMinutes(3), actor: 'system', action: '自动触发归因分析' },
      { at: agoMinutes(3), actor: 'datahub-attribution-v2', action: '完成维度下钻与链路诊断' },
      {
        at: agoMinutes(2),
        actor: alert.resolvedBy ?? 'admin',
        action: alert.resolvedBy ? '确认结论并关闭告警' : '查看结论',
      },
    ],
  };
}

/** 结论标题按链路类型给一句「像人写的」判断，而不是复述告警文案。 */
function primaryCause(kind: string, summary: string): string {
  switch (kind) {
    case 'data':
      return '上游数据采集异常导致指标失真，非业务口径变化';
    case 'payment':
      return '支付通道侧故障导致放款链路中断';
    case 'risk':
      return '风控策略或名单数据异常导致决策结果偏移';
    case 'model':
      return '入模特征分布偏移导致模型输出不稳定';
    case 'service':
      return '中间件资源打满导致服务大面积超时';
    default:
      return summary.length > 24 ? `${summary.slice(0, 24)}…` : summary;
  }
}

/* ============================================================ 便捷查询 */

export function findAlert(id: number): AlertEvent | undefined {
  return alerts.find((item) => item.id === id);
}

export function findRule(id: number): Rule | undefined {
  return rules.find((item) => item.id === id);
}

/* ============================================================ 报表中心 */


export const reportTemplates: ReportTemplate[] = [
  {
    id: 1,
    name: '日度经营日报',
    category: '经营',
    desc: '面向运营与管理层的每日快报：核心 KPI + 告警摘要 + 通道健康度。',
    sections: ['summary', 'core_kpi', 'alert_digest', 'channel_health'],
    owner: 'admin',
    builtin: true,
    updatedAt: agoDays(12),
  },
  {
    id: 2,
    name: '风控资产质量周报',
    category: '风控',
    desc: '面向风控团队：资产质量迁徙、名单质量、额度分布与催收回收。',
    sections: ['summary', 'risk_asset', 'indicator_trend', 'team_actions'],
    owner: 'risk_manager',
    builtin: true,
    updatedAt: agoDays(5),
  },
  {
    id: 3,
    name: '告警复盘专项',
    category: '监控',
    desc: '把一段区间内的全部告警按规则聚合，附 AI 归因结论与处置记录。',
    sections: ['alert_digest', 'indicator_trend', 'summary'],
    owner: 'ops_team',
    builtin: false,
    updatedAt: agoDays(2),
  },
  {
    id: 4,
    name: '模型上线监控周报',
    category: '模型',
    desc: '面向模型团队：PSI 偏移、特征缺失率、推理耗时与 A/B 分流偏差。',
    sections: ['model_monitor', 'indicator_trend', 'team_actions'],
    owner: 'risk_modeler',
    builtin: false,
    updatedAt: agoDays(9),
  },
  {
    id: 5,
    name: 'Ghana 站点快报',
    category: '经营',
    desc: 'Ghana 站点的独立日报，口径与 Uganda 一致但阈值单独配置。',
    sections: ['summary', 'core_kpi', 'channel_health'],
    owner: 'admin',
    builtin: false,
    updatedAt: agoDays(21),
  },
];

export const reportSchedules: ReportSchedule[] = [
  {
    id: 1,
    name: '每日 08:30 经营日报',
    templateId: 1,
    templateName: '日度经营日报',
    cycle: '每日',
    at: '08:30',
    receivers: ['admin', 'ops_team', 'growth_team'],
    channels: ['WECOM', 'EMAIL'],
    enabled: true,
    nextRunAt: nextRun('每日', '08:30'),
    lastRunAt: lastRun('每日', '08:30'),
    lastStatus: 'success',
  },
  {
    id: 2,
    name: '每周一 09:00 资产质量周报',
    templateId: 2,
    templateName: '风控资产质量周报',
    cycle: '每周',
    at: '09:00',
    receivers: ['risk_manager', 'admin'],
    channels: ['EMAIL'],
    enabled: true,
    nextRunAt: nextRun('每周', '09:00'),
    lastRunAt: lastRun('每周', '09:00'),
    lastStatus: 'success',
  },
  {
    id: 3,
    name: '每日 09:10 模型监控周报',
    templateId: 4,
    templateName: '模型上线监控周报',
    cycle: '每日',
    at: '09:10',
    receivers: ['risk_modeler', 'dev_team'],
    channels: ['WECOM'],
    enabled: true,
    nextRunAt: nextRun('每日', '09:10'),
    lastRunAt: lastRun('每日', '09:10'),
    lastStatus: 'failed',
  },
  {
    id: 4,
    name: '月度经营复盘',
    templateId: 1,
    templateName: '日度经营日报',
    cycle: '每月',
    at: '10:00',
    receivers: ['admin', 'finance_team'],
    channels: ['EMAIL', 'INNER_MSG'],
    enabled: false,
    nextRunAt: nextRun('每月', '10:00'),
    lastRunAt: lastRun('每月', '10:00'),
    lastStatus: 'success',
  },
  {
    id: 5,
    name: 'Ghana 站点日报',
    templateId: 5,
    templateName: 'Ghana 站点快报',
    cycle: '每日',
    at: '08:45',
    receivers: ['admin'],
    channels: ['WECOM'],
    enabled: true,
    nextRunAt: nextRun('每日', '08:45'),
    lastRunAt: lastRun('每日', '08:45'),
    lastStatus: 'success',
  },
];

export const reportHistory: ReportRecord[] = Array.from({ length: 26 }, (_, index) => {
  const random = seeded(1000 + index);
  const template = reportTemplates[index % reportTemplates.length];
  const failed = index % 9 === 4;
  const running = index === 0;
  const dayOffset = Math.floor(index / 2) + (index % 2) * 0.5;
  const end = new Date(now() - dayOffset * DAY);
  const start = new Date(end.getTime() - 6 * DAY);
  return {
    id: 5000 + index,
    title: `${template.name} · ${end.toISOString().slice(0, 10)}`,
    templateName: template.name,
    project: index % 7 === 5 ? 'MTN-Ghana' : 'MTN-Uganda',
    range: `${start.toISOString().slice(0, 10)} ~ ${end.toISOString().slice(0, 10)}`,
    generatedAt: agoHours(dayOffset * 24 + 1),
    operator: running ? 'system' : index % 3 === 0 ? 'admin' : template.owner,
    size: `${(0.6 + random() * 3.4).toFixed(1)} MB`,
    format: index % 5 === 0 ? 'XLSX' : index % 7 === 0 ? 'HTML' : 'PDF',
    status: running ? 'running' : failed ? 'failed' : 'success',
    failReason: failed ? '数仓分区未就绪：overdue_dpd_vw 在 03:10 仍未产出当日分区' : null,
  };
});

export const specialReportTemplates: SpecialReportTemplate[] = [
  {
    id: 1,
    name: '新客转化漏斗专项',
    category: '增长',
    desc: '拆解注册 → 授信 → 首贷三段转化，定位流失环节与人群差异。',
    sections: ['summary', 'core_kpi', 'indicator_trend'],
    owner: 'growth_team',
    usageCount: 24,
    updatedAt: agoDays(3),
  },
  {
    id: 2,
    name: '逾期迁徙专项',
    category: '风控',
    desc: 'DPD7 → 30 → 90 的迁徙矩阵，含账龄与客群切片。',
    sections: ['summary', 'risk_asset', 'team_actions'],
    owner: 'risk_manager',
    usageCount: 18,
    updatedAt: agoDays(7),
  },
  {
    id: 3,
    name: '支付通道中断复盘',
    category: '运维',
    desc: '按中断时段汇总通道可用性、影响订单量与补偿口径。',
    sections: ['summary', 'channel_health', 'alert_digest'],
    owner: 'ops_team',
    usageCount: 11,
    updatedAt: agoDays(15),
  },
  {
    id: 4,
    name: '模型上线回评',
    category: '模型',
    desc: '上线后 7 天的 PSI / KS / 分流偏差回评，含是否放量的建议。',
    sections: ['model_monitor', 'indicator_trend', 'summary'],
    owner: 'risk_modeler',
    usageCount: 9,
    updatedAt: agoDays(4),
  },
  {
    id: 5,
    name: '数据链路质量专项',
    category: '数据',
    desc: '采集完整率、同步时延、任务失败率与下游影响面。',
    sections: ['summary', 'alert_digest', 'team_actions'],
    owner: 'data_engineer',
    usageCount: 6,
    updatedAt: agoDays(19),
  },
];

/* ============================================================ 数据分析中心 */

function trendSeries(keys: Array<[string, number, string]>): {
  trend: AnalyticsPayload['trend'];
  series: AnalyticsPayload['series'];
} {
  const days = 14;
  const trend = Array.from({ length: days }, (_, index) => {
    const random = seeded(index * 613 + 17);
    const values: Record<string, number> = {};
    for (const [key, base] of keys) {
      const drift = 1 + (random() - 0.5) * 0.16;
      values[key] = Number((base * drift).toFixed(2));
    }
    return {
      date: new Date(now() - (days - 1 - index) * DAY).toISOString().slice(0, 10),
      values,
    };
  });
  return { trend, series: keys.map(([key, , unit]) => ({ key, label: key, unit })) };
}

function buildAnalytics(
  domain: AnalyticsPayload['domain'],
  payload: Omit<AnalyticsPayload, 'domain' | 'trend' | 'series'> & {
    seriesSeed: Array<[string, number, string]>;
  },
): AnalyticsPayload {
  const { seriesSeed, ...rest } = payload;
  const { trend, series } = trendSeries(seriesSeed);
  return { domain, trend, series, ...rest };
}

export const analytics: Record<AnalyticsPayload['domain'], AnalyticsPayload> = {
  ops: buildAnalytics('ops', {
    title: '运营数据中心',
    subtitle: '放款、还款与用户规模的日度经营视角，口径与运营日报一致。',
    // 三条序列同为「万元」量级，共用一根 Y 轴才读得出来
    seriesSeed: [
      ['放款金额(万元)', 1258, '万元'],
      ['还款金额(万元)', 1120, '万元'],
      ['复借放款(万元)', 780, '万元'],
    ],
    metrics: [
      { key: 'disburse', label: 'T+0 放款金额', value: '1,258', unit: '万元', delta: '+6.2%', deltaTone: 'ok', footnote: '环比昨日，7 日均 1,180 万元' },
      { key: 'repay', label: '还款金额', value: '1,120', unit: '万元', delta: '-3.4%', deltaTone: 'run', footnote: '环比昨日，7 日均 1,196 万元' },
      { key: 'newuser', label: '新增注册', value: '3,200', unit: '人', delta: '+1.8%', deltaTone: 'ok', footnote: '其中 opt-in 成功 3,152 人' },
      { key: 'firstloan', label: '首贷转化率', value: '45.8', unit: '%', delta: '-2.1pt', deltaTone: 'run', footnote: '首贷申请 / 新注册' },
      { key: 'repeat', label: '复贷率', value: '62.1', unit: '%', delta: '+0.6pt', deltaTone: 'ok', footnote: '30 天内复借占比' },
      { key: 'reach', label: '触达成功率', value: '88.3', unit: '%', delta: '-1.2pt', deltaTone: 'run', footnote: '短信 + USSD 合计' },
    ],
    breakdownTitle: '放款金额渠道构成',
    breakdown: [
      { name: 'MTN MoMo', value: 8_420_000, share: 0.669, note: '主通道，占比略有回落', tone: 'ok' },
      { name: 'Airtel Money', value: 2_310_000, share: 0.184, note: '次通道，环比基本持平', tone: 'ok' },
      { name: '银行转账', value: 1_240_000, share: 0.099, note: 'T+1 到账，占比稳定', tone: 'ok' },
      { name: '线下代理', value: 610_000, share: 0.048, note: '仅在 MoMo 中断期间启用', tone: 'wait' },
    ],
    insights: [
      { title: '放款规模回升但还款承压', detail: '放款环比 +6.2%，还款环比 -3.4%，剪刀差扩大到 138 万元，需关注是否与 MoMo 通道到账率下降相关。', tone: 'run' },
      { title: '首贷转化率连续三日下滑', detail: '从 48.6% 降至 45.8%，与授信通过率下降同步，建议联查风控策略变更记录。', tone: 'err' },
      { title: '触达成功率小幅回落', detail: 'USSD 通道夜间维护窗口内波动，已触发 P2 观察项，暂不需要人工介入。', tone: 'wait' },
    ],
  }),

  risk: buildAnalytics('risk', {
    title: '风控数据中心',
    subtitle: '资产质量、名单质量与额度分布的日度视角。',
    // 三条逾期率同为百分比，量级 1%~6% 相近
    seriesSeed: [
      ['DPD30+(%)', 3.2, '%'],
      ['DPD7+(%)', 5.8, '%'],
      ['DPD90+(%)', 1.2, '%'],
    ],
    metrics: [
      { key: 'dpd30', label: '逾期率 DPD30+', value: '3.2', unit: '%', delta: '+0.4pt', deltaTone: 'run', footnote: '红线 5%，当前距离红线 1.8pt' },
      { key: 'dpd90', label: '逾期率 DPD90+', value: '1.2', unit: '%', delta: '+0.1pt', deltaTone: 'run', footnote: '严重坏账口径' },
      { key: 'recovery', label: '催收回收率', value: '78.5', unit: '%', delta: '-2.3pt', deltaTone: 'err', footnote: '7 日均 80.9%，已触发 P1' },
      { key: 'blacklist', label: '黑名单命中率', value: '8.5', unit: '%', delta: '+0.6pt', deltaTone: 'wait', footnote: '申请人群质量指标' },
      { key: 'limit', label: '额度使用率', value: '58.3', unit: '%', delta: '+1.1pt', deltaTone: 'wait', footnote: '已用 / 总授信' },
      { key: 'overlimit', label: '超额放款笔数', value: '3', unit: '笔', delta: '0', deltaTone: 'ok', footnote: '阈值为 50 笔[1日均]' },
    ],
    breakdownTitle: '逾期余额客群构成',
    breakdown: [
      { name: '首贷客群', value: 8_600_000, share: 0.452, note: '首贷客群是主要贡献方，风险高于老客', tone: 'err' },
      { name: '复贷客群', value: 5_100_000, share: 0.268, note: '复贷客群表现稳定', tone: 'ok' },
      { name: '提额客群', value: 3_200_000, share: 0.168, note: '近 30 天提额用户，需单独观察', tone: 'run' },
      { name: '白名单客群', value: 2_100_000, share: 0.112, note: '白名单质量优于大盘', tone: 'ok' },
    ],
    insights: [
      { title: '首贷客群贡献近半逾期余额', detail: '首贷客群占逾期余额 45.2%，而其在贷占比仅 31%，风险敞口显著偏高，建议收紧首贷额度策略。', tone: 'err' },
      { title: '回收率下滑与催收人力相关', detail: '回收率 7 日均已跌破 60% 阈值边界，同期催收在岗人数下降 12%，两者时间点吻合。', tone: 'run' },
      { title: '白名单与名单同步正常', detail: '白名单通过率 95.3%，名单同步状态 SYNCED，名单侧无需处置。', tone: 'ok' },
    ],
  }),

  model: buildAnalytics('model', {
    title: '模型数据中心',
    subtitle: '模型稳定性、入模数据质量与实验分流的日度视角。',
    /*
     * 三条序列同为 PSI（无单位、0.1 量级）。
     * 走势图共用一根 Y 轴，把「推理耗时(ms) 85」和「PSI 0.12」画在一起，
     * 小值序列会被压成贴底的一条直线 —— 同图必须同单位、量级接近。
     */
    seriesSeed: [
      ['模型 PSI', 0.12, ''],
      ['特征 PSI', 0.09, ''],
      ['分数 PSI', 0.15, ''],
    ],
    metrics: [
      { key: 'psi', label: '模型 PSI', value: '0.12', unit: '', delta: '+0.03', deltaTone: 'wait', footnote: '阈值 0.25，当前稳定' },
      { key: 'ks', label: '模型 KS', value: '0.412', unit: '', delta: '-0.018', deltaTone: 'wait', footnote: '上线基线 0.430' },
      { key: 'null', label: '特征缺失率', value: '1.5', unit: '%', delta: '+0.2pt', deltaTone: 'wait', footnote: '阈值 5%[7日均]' },
      { key: 'latency', label: '推理耗时', value: '85', unit: 'ms', delta: '+6', deltaTone: 'ok', footnote: 'P95 为 148ms，阈值 200ms' },
      { key: 'split', label: 'A/B 分流偏差', value: '2.1', unit: '%', delta: '-0.4pt', deltaTone: 'ok', footnote: '阈值 10%' },
      { key: 'abscore', label: '实验组通过率', value: '71.6', unit: '%', delta: '+1.4pt', deltaTone: 'ok', footnote: '对照组 70.2%' },
    ],
    breakdownTitle: '特征组缺失率排名',
    breakdown: [
      { name: '设备指纹特征组', value: 4.2, share: 0.42, note: '缺失率最高，主要来自低端机型', tone: 'run' },
      { name: '运营商画像特征组', value: 2.8, share: 0.28, note: 'Airtel 号码回传延迟导致', tone: 'run' },
      { name: '行为序列特征组', value: 1.9, share: 0.19, note: '与大盘持平', tone: 'ok' },
      { name: '征信类特征组', value: 1.1, share: 0.11, note: '稳定', tone: 'ok' },
    ],
    insights: [
      { title: '模型稳定性良好，暂不需重训', detail: 'PSI 0.12 远低于 0.25 阈值，KS 0.412 相对上线基线 0.430 仅回落 0.018，处于可接受区间。', tone: 'ok' },
      { title: '设备指纹特征组缺失率需关注', detail: '缺失率 4.2%，接近 5% 阈值上限，且在低端机型上集中，若继续上升会触发 P1 告警。', tone: 'run' },
      { title: '特征 PSI 与分数 PSI 同步抬升', detail: '特征 PSI 0.09、分数 PSI 0.15，均低于 0.25 阈值；两者同向抬升但尚未收敛，下个观察窗需要复看。', tone: 'run' },
      { title: 'A/B 实验分流正常', detail: '分流偏差 2.1%，实验组通过率较对照组高 1.4pt，可考虑按计划放量。', tone: 'ok' },
    ],
  }),
};

/* ============================================================ 账号与权限 */

export const permissionTree: PermissionNode[] = [
  {
    key: 'indicator',
    label: '指标字典',
    children: [
      { key: 'indicator.view', label: '查看指标', desc: '查看指标定义、口径 SQL 与血缘' },
      { key: 'indicator.edit', label: '编辑指标', desc: '新增 / 修改指标口径，需走数仓变更' },
    ],
  },
  {
    key: 'alert',
    label: '告警与监控',
    children: [
      { key: 'alert.monitor', label: '监控面板', desc: '查看核心指标监控面板' },
      { key: 'alert.list', label: '告警列表', desc: '查看活动 / 全量 / 已屏蔽告警' },
      { key: 'alert.config', label: '规则配置', desc: '新建、编辑、启停告警规则' },
      { key: 'alert.close', label: '告警处置', desc: '清除告警、填写处置结论' },
    ],
  },
  {
    key: 'ai',
    label: 'AI 能力',
    children: [
      { key: 'ai.analyze', label: 'AI 归因分析', desc: '对告警发起大模型归因' },
      { key: 'ai.fill', label: 'AI 填充规则', desc: '用自然语言生成规则草稿' },
    ],
  },
  {
    key: 'report',
    label: '报表中心',
    children: [
      { key: 'report.view', label: '查看报表', desc: '查看历史报表与模板' },
      { key: 'report.generate', label: '生成报表', desc: '手动生成并导出报表' },
      { key: 'report.config', label: '报表配置', desc: '维护模板与定时推送' },
    ],
  },
  {
    key: 'data',
    label: '数据分析',
    children: [{ key: 'data.view', label: '数据中心', desc: '运营 / 风控 / 模型数据中心' }],
  },
  {
    key: 'system',
    label: '系统设置',
    children: [
      { key: 'system.account', label: '账号管理', desc: '新增 / 停用账号，绑定角色' },
      { key: 'system.rbac', label: '角色权限', desc: '维护角色与权限点分配' },
    ],
  },
];

/** 全部权限 key，用于「全选」和角色表单的默认展开。 */
export const allPermissionKeys: string[] = permissionTree.flatMap((node) =>
  (node.children ?? []).map((child) => child.key),
);

export const roles: Role[] = [
  {
    name: 'Admin',
    desc: '平台管理员，拥有全部权限',
    perms: ['*'],
    builtin: true,
    accountCount: 1,
    updatedAt: agoDays(30),
  },
  {
    name: '风控',
    desc: '风控团队，可维护指标与规则、执行 AI 归因',
    perms: ['indicator.view', 'indicator.edit', 'alert.monitor', 'alert.list', 'alert.config', 'ai.analyze', 'ai.fill', 'data.view'],
    builtin: true,
    accountCount: 1,
    updatedAt: agoDays(18),
  },
  {
    name: '运维',
    desc: '运维团队，负责告警处置与报表查看',
    perms: ['indicator.view', 'alert.monitor', 'alert.list', 'alert.close', 'ai.analyze', 'report.view', 'data.view'],
    builtin: true,
    accountCount: 1,
    updatedAt: agoDays(11),
  },
  {
    name: '运营',
    desc: '运营团队，可维护指标、配置规则与报表',
    perms: ['indicator.view', 'indicator.edit', 'alert.monitor', 'alert.list', 'alert.config', 'report.view', 'report.generate', 'data.view'],
    builtin: true,
    accountCount: 1,
    updatedAt: agoDays(6),
  },
  {
    name: '模型',
    desc: '模型团队，只读指标与告警，可查看数据中心',
    perms: ['indicator.view', 'alert.list', 'data.view'],
    builtin: true,
    accountCount: 1,
    updatedAt: agoDays(23),
  },
  {
    name: '研发',
    desc: '研发团队，负责服务类告警的监控与处置',
    perms: ['indicator.view', 'alert.monitor', 'alert.list', 'alert.close', 'report.view'],
    builtin: true,
    accountCount: 1,
    updatedAt: agoDays(14),
  },
  {
    name: '数据',
    desc: '数据团队，负责采集与同步链路',
    perms: ['indicator.view', 'indicator.edit', 'alert.monitor', 'alert.list', 'ai.analyze', 'data.view'],
    builtin: false,
    accountCount: 0,
    updatedAt: agoDays(9),
  },
];

export const accounts: Account[] = [
  {
    login: 'tanghu',
    name: '唐虎',
    email: 'tanghu@mindigital.com',
    roles: ['Admin'],
    status: 'ACTIVE',
    lastLoginAt: agoMinutes(9),
    createdAt: agoDays(120),
  },
  {
    login: 'risk01',
    name: '风控专员',
    email: 'risk01@mindigital.com',
    roles: ['风控', '运维'],
    status: 'ACTIVE',
    lastLoginAt: agoMinutes(140),
    createdAt: agoDays(96),
  },
  {
    login: 'ops01',
    name: '运维值班',
    email: 'ops01@mindigital.com',
    roles: ['运维'],
    status: 'ACTIVE',
    lastLoginAt: agoHours(5),
    createdAt: agoDays(88),
  },
  {
    login: 'opsmgr',
    name: '运营经理',
    email: 'opsmgr@mindigital.com',
    roles: ['运营'],
    status: 'ACTIVE',
    lastLoginAt: agoHours(2),
    createdAt: agoDays(74),
  },
  {
    login: 'model01',
    name: '模型专家',
    email: 'model01@mindigital.com',
    roles: ['模型'],
    status: 'ACTIVE',
    lastLoginAt: agoHours(21),
    createdAt: agoDays(63),
  },
  {
    login: 'dev01',
    name: '研发开发',
    email: 'dev01@mindigital.com',
    roles: ['研发'],
    status: 'ACTIVE',
    lastLoginAt: agoDays(2),
    createdAt: agoDays(52),
  },
  {
    login: 'data01',
    name: '数据工程',
    email: 'data01@mindigital.com',
    roles: ['数据'],
    status: 'ACTIVE',
    lastLoginAt: agoHours(8),
    createdAt: agoDays(41),
  },
  {
    login: 'temp01',
    name: '外包临时账号',
    email: 'temp01@mindigital.com',
    roles: ['模型'],
    status: 'DISABLED',
    lastLoginAt: agoDays(37),
    createdAt: agoDays(40),
  },
];
