/*
 * DataHub 领域模型。
 *
 * 约定：
 * - 字段用 camelCase，和后端 JSON 一一对应，页面不重新映射。
 * - 时间统一 ISO 字符串，展示交给 lib/format.ts。
 * - 枚举用大写字面量（P0 / DAILY / ONLINE），和数仓侧的口径保持一致，
 *   中文展示在 lib/format.ts 的 *_TEXT 映射里，页面不要自己写 if 翻译。
 */

export type Tone = 'ok' | 'run' | 'err' | 'wait';

/* ============================================================ 指标字典 */

export type IndicatorType = 'NUMERIC' | 'STATE' | 'STATISTICAL';
export type Granularity = 'REALTIME' | 'HOURLY' | 'DAILY';
export type IndicatorStatus = 'ONLINE' | 'OFFLINE' | 'PAUSED';

/** 指标的可见性：只有 PUBLISHED 的指标才能被规则引用。 */
export type IndicatorVisibility = 'PUBLISHED' | 'DRAFT';

export interface IndicatorSummary {
  id: number;
  name: string;
  desc: string;
  type: IndicatorType;
  granularity: Granularity;
  /** 调度频率文案，例如「每日08:00」「每小时」。 */
  freq: string;
  project: string;
  /** 宽表（视图名），指标值的物理来源。 */
  table: string;
  /** 口径 SQL 在数仓仓库里的路径。 */
  sql: string;
  status: IndicatorStatus;
  /** 当前值：数值型是 number，状态型是枚举字符串。 */
  baseValue: number | string;
  /** 展示单位，'%' / '元' / '笔' / ''（状态型无单位）。 */
  unit: string;
  owner: string;
  tags: string[];
  visibility: IndicatorVisibility;
  /** 关联告警：有多少条启用规则引用这个指标。 */
  ruleCount: number;
  updatedAt: string;
}

export interface IndicatorPoint {
  at: string;
  value: number;
}

export interface IndicatorDetail extends IndicatorSummary {
  /** 近 7 天序列，用于详情里的走势图。 */
  series: IndicatorPoint[];
  /** 引用本指标的规则 id。 */
  ruleIds: number[];
  /** 口径 SQL 正文（详情面板里展示，只读）。 */
  sqlText: string;
  /** 血缘：上游来源表 + 下游消费方。 */
  lineage: { upstream: string[]; downstream: string[] };
  /** 最近一次连通性自检结果。 */
  lastCheck: { at: string; ok: boolean; note: string };
}

/* ============================================================ 告警规则 */

export type AlertLevel = 'P0' | 'P1' | 'P2' | 'P3';
export type CompareOp = '>' | '>=' | '<' | '<=' | '=' | '!=' | 'IN' | 'NOT IN';
/** 取值窗口：当前值 / 1 日均 / 7 日均。 */
export type ValueWindow = 'current' | '1D_AVG' | '7D_AVG';
export type Channel = 'WECOM' | 'EMAIL' | 'INNER_MSG';

export interface RuleCondition {
  indicatorId: number;
  indicatorName: string;
  op: CompareOp;
  threshold: string;
  window: ValueWindow;
}

/**
 * 告警条件表达式：外层数组是 OR，内层数组是 AND。
 * 即 [[a,b],[c]] 表示 (a AND b) OR c —— 和 v10 原型的 groups 结构一致。
 */
export type ConditionGroups = RuleCondition[][];

export interface Rule {
  id: number;
  name: string;
  desc: string;
  project: string;
  level: AlertLevel;
  /** 评估周期：15min / 1H / 1D。 */
  cycle: string;
  groups: ConditionGroups;
  /** 连续命中几次才真正告警，用来压抖动。 */
  hitTimes: number;
  /** 累计命中窗口（分钟），0 表示不累计。 */
  cumulativeHit: number;
  receivers: string[];
  channels: Channel[];
  /** 静默期（分钟），0 表示不静默。 */
  silence: number;
  enabled: boolean;
  lastTriggerAt: string | null;
  updatedAt: string;
}

/* ============================================================ 告警事件 */

export type AlertStatus = 'ACTIVE' | 'CLOSED' | 'MUTED';

export interface AlertEvent {
  id: number;
  ruleId: number;
  ruleName: string;
  level: AlertLevel;
  project: string;
  /** 异常简述：一句话说清「什么值、偏成什么样、影响面」。 */
  summary: string;
  status: AlertStatus;
  /** 命中次数。同一规则短时间内重复触发会累加，不当成新事件。 */
  hitCount: number;
  /** 评估窗口的数据日期，对应告警自身的「数据时点」。 */
  dataDate: string;
  firstSeenAt: string;
  lastSeenAt: string;
  /** 确认人 / 处置人 */
  resolvedBy: string | null;
  resolution: string | null;
  resolvedAt: string | null;
  /** 屏蔽到期时间，仅 MUTED 状态有值。 */
  mutedUntil: string | null;
  /** 是否已做过 AI 归因分析。 */
  aiAnalyzed: boolean;
}

/* ============================================================ 核心指标监控 */

export interface MonitorCard {
  ruleId: number;
  ruleName: string;
  level: AlertLevel;
  project: string;
  cycle: string;
  /** 关联的指标名，卡片上以 chip 展示。 */
  relatedIndicators: string[];
  /** 条件的人话表达，例如「注册成功率 < 90[7日均] AND 数据源采集状态 IN MISSING,TIMEOUT」。 */
  conditionText: string;
  /** 当前是否处于触发中。 */
  firing: boolean;
  activeCount: number;
  lastTriggerAt: string | null;
  tone: Tone;
}

export interface MonitorSummary {
  level: AlertLevel;
  label: string;
  activeCount: number;
}

export interface MonitorPayload {
  summary: MonitorSummary[];
  cards: MonitorCard[];
  /** 已启用规则总数，卡片墙只说「共 N 条」。 */
  enabledRuleCount: number;
}

/* ============================================================ AI 归因分析 */

export interface AiDimensionRow {
  /** 下钻维度名，例如「渠道」「机型」「地区」。 */
  dimension: string;
  value: string;
  /** 该维度下的样本量。 */
  total: number;
  /** 其中异常的量。 */
  anomalies: number;
  /** 异常占比 0~1。 */
  ratio: number;
  note: string;
}

export interface AiLinkStep {
  order: number;
  node: string;
  status: 'ok' | 'warn' | 'err';
  /** 该节点观察到的现象。 */
  note: string;
  at: string;
}

export interface AiBaselineRow {
  metric: string;
  current: number;
  baseline: number;
  /** (current - baseline) / baseline，带符号。 */
  delta: number;
  unit: string;
  verdict: 'ok' | 'warn' | 'err';
}

export interface AiConclusion {
  severity: AlertLevel;
  title: string;
  summary: string;
  actions: string[];
  /** 置信度 0~1。 */
  confidence: number;
  owner: string;
}

export interface AiAuditEntry {
  at: string;
  actor: string;
  action: string;
}

export interface AiAnalysis {
  alertId: number;
  generatedAt: string;
  model: string;
  /** Tab1 维度下钻 */
  dimensions: AiDimensionRow[];
  /** Tab2 链路诊断 */
  link: AiLinkStep[];
  /** Tab3 基线对比 */
  baseline: AiBaselineRow[];
  /** Tab4 结论处置 */
  conclusion: AiConclusion;
  auditLog: AiAuditEntry[];
}

/* ============================================================ 报表中心 */

export type ReportSectionKey =
  | 'summary'
  | 'core_kpi'
  | 'alert_digest'
  | 'indicator_trend'
  | 'risk_asset'
  | 'channel_health'
  | 'model_monitor'
  | 'team_actions';

export interface ReportTemplate {
  id: number;
  name: string;
  category: string;
  desc: string;
  /** 包含的章节 key，顺序即渲染顺序。 */
  sections: ReportSectionKey[];
  owner: string;
  /** 内置模板不允许删除，只能复制后改。 */
  builtin: boolean;
  updatedAt: string;
}

export interface ReportSchedule {
  id: number;
  name: string;
  templateId: number;
  templateName: string;
  /** 推送周期：每日 / 每周 / 每月。 */
  cycle: '每日' | '每周' | '每月';
  /** 具体时点，例如 "08:30"。 */
  at: string;
  receivers: string[];
  channels: Channel[];
  enabled: boolean;
  nextRunAt: string;
  lastRunAt: string | null;
  lastStatus: 'success' | 'failed' | 'running' | null;
}

export interface ReportRecord {
  id: number;
  title: string;
  templateName: string;
  project: string;
  /** 数据区间，例如 "2026-08-01 ~ 2026-08-10"。 */
  range: string;
  generatedAt: string;
  operator: string;
  /** 文件大小文案，例如 "1.8 MB"。 */
  size: string;
  format: 'PDF' | 'XLSX' | 'HTML';
  status: 'success' | 'failed' | 'running';
  failReason: string | null;
}

export interface SpecialReportTemplate {
  id: number;
  name: string;
  category: string;
  desc: string;
  sections: ReportSectionKey[];
  owner: string;
  /** 被引用次数，用来排序「最常用」。 */
  usageCount: number;
  updatedAt: string;
}

/* ============================================================ 数据分析中心 */

export interface AnalyticsMetric {
  key: string;
  label: string;
  value: string;
  unit: string;
  delta: string;
  deltaTone: Tone;
  footnote: string;
}

export interface AnalyticsTrendPoint {
  date: string;
  /** 每个序列一条，key 与 AnalyticsSeries.key 对应。 */
  values: Record<string, number>;
}

export interface AnalyticsSeries {
  key: string;
  label: string;
  unit: string;
}

export interface AnalyticsBreakdownRow {
  name: string;
  value: number;
  /** 占比 0~1 */
  share: number;
  note: string;
  tone: Tone;
}

export interface AnalyticsInsight {
  title: string;
  detail: string;
  tone: Tone;
}

export interface AnalyticsPayload {
  domain: 'ops' | 'risk' | 'model';
  title: string;
  subtitle: string;
  metrics: AnalyticsMetric[];
  series: AnalyticsSeries[];
  trend: AnalyticsTrendPoint[];
  breakdownTitle: string;
  breakdown: AnalyticsBreakdownRow[];
  insights: AnalyticsInsight[];
}

/* ============================================================ 账号与权限 */

export type AccountStatus = 'ACTIVE' | 'DISABLED';

export interface Account {
  login: string;
  name: string;
  email: string;
  /** 绑定的角色名，可多绑。 */
  roles: string[];
  status: AccountStatus;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface Role {
  name: string;
  desc: string;
  /** 权限 key 列表，'*' 表示全部。 */
  perms: string[];
  builtin: boolean;
  accountCount: number;
  updatedAt: string;
}

export interface PermissionNode {
  key: string;
  label: string;
  desc?: string;
  children?: PermissionNode[];
}
