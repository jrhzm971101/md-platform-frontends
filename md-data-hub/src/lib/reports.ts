/*
 * 报表章节与通知渠道的展示文案。
 *
 * 放在 lib 而不是 api/mock：章节键是「报表模板的结构」，真后端返回的模板
 * 也要按同一套键渲染。放进 mock 目录会让页面为了一个中文映射而 import mock，
 * 联调切到真后端时整包 mock 数据会被一起打进产物。
 */
import type { Channel, ReportRecord, ReportSectionKey } from '@/api/types';

export interface ReportSectionMeta {
  key: ReportSectionKey;
  label: string;
  desc: string;
  /** 章节归属域，用于在选章节时分组。 */
  group: string;
}

/**
 * 章节清单，顺序即「一份报表里章节的默认排列顺序」。
 * 从执行摘要开头、团队待办结尾是有意的：先给结论，再给证据，最后才是行动项。
 */
export const REPORT_SECTIONS: ReportSectionMeta[] = [
  { key: 'summary', label: '执行摘要', desc: '本期关键结论与需要人工介入的事项', group: '通用' },
  { key: 'core_kpi', label: '核心 KPI', desc: '放款、还款、注册、授信四个环节的当值与环比', group: '通用' },
  { key: 'alert_digest', label: '告警摘要', desc: '按 P0→P3 分组的告警条数、TOP 规则与处置状态', group: '监控' },
  { key: 'indicator_trend', label: '指标走势', desc: '选定指标的近 N 天折线，含基线对比', group: '监控' },
  { key: 'risk_asset', label: '资产质量', desc: 'DPD7+/30+/90+、回收率、在贷余额与迁徙率', group: '风控' },
  { key: 'channel_health', label: '通道健康度', desc: 'MoMo / 支付通道成功率、耗时与中断时长', group: '运营' },
  { key: 'model_monitor', label: '模型监控', desc: 'PSI、特征缺失率、推理耗时与分流偏差', group: '模型' },
  { key: 'team_actions', label: '团队待办', desc: '按责任团队汇总本期未闭环事项', group: '通用' },
];

/** 章节键按渲染顺序排列，选章节时用它把用户勾选结果重排成最终顺序。 */
export const reportSectionKeys: ReportSectionKey[] = REPORT_SECTIONS.map((item) => item.key);

const SECTION_BY_KEY = new Map(REPORT_SECTIONS.map((item) => [item.key, item]));

/** 章节中文名。查不到时回落到键本身 —— 后端加了新章节也不应该显示成空白。 */
export function sectionLabel(key: ReportSectionKey): string {
  return SECTION_BY_KEY.get(key)?.label ?? key;
}

/** 模板里的章节列表 → 一句话文案，卡片上一行放得下。 */
export function sectionSummary(sections: ReportSectionKey[]): string {
  return sections.map(sectionLabel).join(' · ');
}

export const CHANNEL_TEXT: Record<Channel, string> = {
  WECOM: '企业微信',
  EMAIL: '邮件',
  INNER_MSG: '站内信',
};

export const REPORT_STATUS_TEXT: Record<ReportRecord['status'], string> = {
  success: '已完成',
  failed: '失败',
  running: '生成中',
};
