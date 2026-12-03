/**
 * mock 数据的一致性测试。
 *
 * 这一组测试盯的是「页面之间数字对不上」这类问题 —— v10 原型里监控卡片上的
 * 数字是写死的常量，和告警列表永远对不上。数据是 mock 的，但页面之间的
 * 结算关系必须是真算出来的，所以这里把关系钉住。
 */
import { describe, expect, it } from 'vitest';
import {
  accounts,
  allPermissionKeys,
  alerts,
  analytics,
  buildIndicatorDetail,
  buildMonitor,
  indicators,
  permissionTree,
  reportHistory,
  reportSchedules,
  reportTemplates,
  roles,
  rules,
} from './dataset';

const PROJECTS = ['MTN-Uganda', 'MTN-Ghana'];

describe('指标与规则的口径一致', () => {
  it('每条规则条件引用的指标 id 都能在指标字典里找到', () => {
    const byId = new Map(indicators.map((item) => [item.id, item]));
    for (const rule of rules) {
      for (const condition of rule.groups.flat()) {
        const indicator = byId.get(condition.indicatorId);
        expect(indicator, `规则「${rule.name}」引用了不存在的指标 #${condition.indicatorId}`).toBeDefined();
        // 指标名是冗余存在规则里的（避免展示时再查一次字典），必须和字典一致
        expect(condition.indicatorName).toBe(indicator!.name);
      }
    }
  });

  it('规则与它引用的指标在同一个项目下，不会出现跨国引用', () => {
    const byId = new Map(indicators.map((item) => [item.id, item]));
    for (const rule of rules) {
      for (const condition of rule.groups.flat()) {
        expect(byId.get(condition.indicatorId)!.project).toBe(rule.project);
      }
    }
  });

  it('指标的 ruleCount 等于引用它的启用规则数', () => {
    for (const indicator of indicators) {
      const referenced = rules.filter(
        (rule) =>
          rule.enabled &&
          rule.groups.flat().some((condition) => condition.indicatorId === indicator.id),
      ).length;
      expect(indicator.ruleCount, `指标「${indicator.name}」的关联告警数对不上`).toBe(referenced);
    }
  });

  it('告警的 ruleId 都能找到对应规则，且级别与项目继承自规则', () => {
    const byId = new Map(rules.map((item) => [item.id, item]));
    for (const alert of alerts) {
      const rule = byId.get(alert.ruleId);
      expect(rule, `告警 #${alert.id} 找不到规则 #${alert.ruleId}`).toBeDefined();
      expect(alert.level).toBe(rule!.level);
      expect(alert.project).toBe(rule!.project);
    }
  });
});

describe('监控面板与告警列表必须自洽', () => {
  for (const project of PROJECTS) {
    it(`${project}：卡片数量等于该项目的启用规则数`, () => {
      const payload = buildMonitor(project);
      const enabled = rules.filter((rule) => rule.project === project && rule.enabled);
      expect(payload.cards).toHaveLength(enabled.length);
      expect(payload.enabledRuleCount).toBe(enabled.length);
    });

    it(`${project}：卡片的触发状态与活动告警一一对应`, () => {
      const payload = buildMonitor(project);
      for (const card of payload.cards) {
        const active = alerts.filter(
          (alert) => alert.ruleId === card.ruleId && alert.status === 'ACTIVE',
        );
        expect(card.firing).toBe(active.length > 0);
        expect(card.activeCount).toBe(active.length);
        expect(card.tone).toBe(active.length > 0 ? 'err' : 'ok');
        // 触发中的卡片最近触发时间必须取活动告警里的最新一次，
        // 否则卡片会显示成规则自己的 lastTriggerAt（可能是几天前）
        if (active.length) {
          const latest = active.map((item) => item.lastSeenAt).sort().at(-1);
          expect(card.lastTriggerAt).toBe(latest);
        }
      }
    });

    it(`${project}：级别汇总的活动数等于活动告警数`, () => {
      const payload = buildMonitor(project);
      const total = payload.summary.reduce((sum, item) => sum + item.activeCount, 0);
      const actual = alerts.filter(
        (alert) => alert.project === project && alert.status === 'ACTIVE',
      ).length;
      expect(total).toBe(actual);
    });

    it(`${project}：卡片按 P0 → P3 排序`, () => {
      const rank = { P0: 0, P1: 1, P2: 2, P3: 3 };
      const levels = buildMonitor(project).cards.map((card) => rank[card.level]);
      expect([...levels].sort((a, b) => a - b)).toEqual(levels);
    });

    it(`${project}：卡片上的条件表达式与该规则的 groups 一致`, () => {
      const payload = buildMonitor(project);
      const byId = new Map(rules.map((item) => [item.id, item]));
      for (const card of payload.cards) {
        const rule = byId.get(card.ruleId)!;
        expect(card.relatedIndicators).toEqual([
          ...new Set(rule.groups.flat().map((condition) => condition.indicatorName)),
        ]);
      }
    });
  }
});

describe('指标详情', () => {
  it('近 7 天走势正好 7 个点，且时间递增', () => {
    const detail = buildIndicatorDetail(indicators[0].id)!;
    expect(detail.series).toHaveLength(7);
    const times = detail.series.map((point) => Date.parse(point.at));
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });

  it('详情里的 ruleIds 与规则表里的引用一致', () => {
    const target = indicators[0];
    const detail = buildIndicatorDetail(target.id)!;
    const expected = rules
      .filter((rule) => rule.groups.flat().some((condition) => condition.indicatorId === target.id))
      .map((rule) => rule.id)
      .sort((a, b) => a - b);
    expect([...detail.ruleIds].sort((a, b) => a - b)).toEqual(expected);
  });

  it('不存在的指标 id 返回 null 而不是抛错', () => {
    expect(buildIndicatorDetail(999_999)).toBeNull();
  });
});

describe('报表数据', () => {
  it('模板的章节都在合法章节键里，且非空', () => {
    const valid = new Set(reportTemplates.flatMap((item) => item.sections));
    for (const template of reportTemplates) {
      expect(template.sections.length).toBeGreaterThan(0);
      for (const key of template.sections) expect(valid.has(key)).toBe(true);
    }
  });

  it('模板 id 唯一，推送任务引用的模板都存在', () => {
    const ids = new Set(reportTemplates.map((item) => item.id));
    expect(ids.size).toBe(reportTemplates.length);
    for (const schedule of reportSchedules) {
      expect(ids.has(schedule.templateId), `推送任务「${schedule.name}」的模板不存在`).toBe(true);
    }
  });

  it('失败的报表必须带失败原因，成功的必须没有', () => {
    for (const record of reportHistory) {
      if (record.status === 'failed') expect(record.failReason, `#${record.id} 缺失败原因`).toBeTruthy();
      else expect(record.failReason).toBeNull();
    }
  });

  it('推送任务的「下次运行」一定在未来、「上次运行」一定在过去', () => {
    // 「下次运行 · 3 小时前」是自相矛盾的，用户会立刻不再相信这个页面
    for (const schedule of reportSchedules) {
      expect(Date.parse(schedule.nextRunAt), `「${schedule.name}」的下次运行已过期`).toBeGreaterThan(Date.now());
      if (schedule.lastRunAt) {
        expect(Date.parse(schedule.lastRunAt), `「${schedule.name}」的上次运行在未来`).toBeLessThanOrEqual(Date.now());
      }
    }
  });

  it('生成时间倒序：第一页看到的是最近的报表', () => {
    const times = reportHistory.map((item) => Date.parse(item.generatedAt));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it('历史报表的文件大小不是一个值复制 26 遍', () => {
    // seeded(1000 + index) 曾经因为随机数发生器没打散种子，26 条记录全写着 0.6 MB。
    const sizes = new Set(reportHistory.map((item) => item.size));
    expect(sizes.size).toBeGreaterThan(reportHistory.length / 2);
  });
});

describe('数据中心', () => {
  it('三个域都有指标、序列与走势', () => {
    for (const domain of ['ops', 'risk', 'model'] as const) {
      const payload = analytics[domain];
      expect(payload.domain).toBe(domain);
      expect(payload.metrics.length).toBeGreaterThan(0);
      expect(payload.series.length).toBeGreaterThan(0);
      expect(payload.trend.length).toBeGreaterThan(0);
    }
  });

  it('每个走势点都带齐所有序列的取值，否则折线会断', () => {
    for (const payload of Object.values(analytics)) {
      for (const point of payload.trend) {
        for (const serie of payload.series) {
          expect(typeof point.values[serie.key], `${payload.domain} 缺 ${serie.key}`).toBe('number');
        }
      }
    }
  });

  it('同一张走势图里的序列必须同单位、量级接近', () => {
    // 走势图共用一根 Y 轴：混入量级差一个数量级的序列，
    // 小值序列会被压成贴底的一条直线，等于没画。
    for (const payload of Object.values(analytics)) {
      const units = new Set(payload.series.map((item) => item.unit));
      expect(units.size, `${payload.domain} 的序列单位不一致：${[...units].join(' / ')}`).toBe(1);

      const peaks = payload.trend.map((point) =>
        Math.max(...payload.series.map((item) => Math.abs(point.values[item.key] ?? 0))),
      );
      const max = Math.max(...peaks);
      const min = Math.min(...peaks);
      expect(max / (min || 1), `${payload.domain} 的序列量级相差过大`).toBeLessThan(10);
    }
  });

  it('占比构成的 share 加起来约等于 1', () => {
    for (const payload of Object.values(analytics)) {
      const sum = payload.breakdown.reduce((acc, row) => acc + row.share, 0);
      expect(Math.abs(sum - 1)).toBeLessThan(0.02);
    }
  });

  it('每条序列自己要有波动，不能被压成一条水平线', () => {
    // 序列的种子是 index 递增出来的，随机数发生器若不先把种子打散，
    // 第一条序列会退化成常数 —— 图上看着有图，实际是一条死平线。
    for (const payload of Object.values(analytics)) {
      for (const serie of payload.series) {
        const values = payload.trend.map((point) => point.values[serie.key]);
        expect(new Set(values).size, `${payload.domain} 的「${serie.key}」是常数 ${values[0]}`).toBeGreaterThan(1);

        const spread = (Math.max(...values) - Math.min(...values)) / Math.abs(values[0] || 1);
        expect(spread, `${payload.domain} 的「${serie.key}」波动过小，折线看不出来`).toBeGreaterThan(0.02);
      }
    }
  });
});

describe('权限', () => {
  it('权限树的分组节点不是权限点：allPermissionKeys 只含叶子', () => {
    const groupKeys = permissionTree.map((node) => node.key);
    for (const key of groupKeys) {
      expect(allPermissionKeys).not.toContain(key);
    }
  });

  it('allPermissionKeys 与树上的叶子节点完全一致', () => {
    const leaves = permissionTree.flatMap((node) => (node.children ?? []).map((child) => child.key));
    expect([...allPermissionKeys].sort()).toEqual([...leaves].sort());
  });

  it('权限 key 不重复', () => {
    expect(new Set(allPermissionKeys).size).toBe(allPermissionKeys.length);
  });

  it('角色的权限要么是通配 *，要么都是合法权限点', () => {
    for (const role of roles) {
      if (role.perms.includes('*')) {
        expect(role.perms).toEqual(['*']);
        continue;
      }
      for (const perm of role.perms) {
        expect(allPermissionKeys, `角色「${role.name}」有非法权限点 ${perm}`).toContain(perm);
      }
    }
  });

  it('每个账号的角色都能在角色表里找到 —— 找不到会让账号静默失去全部权限', () => {
    const names = new Set(roles.map((item) => item.name));
    for (const account of accounts) {
      expect(account.roles.length).toBeGreaterThan(0);
      for (const role of account.roles) {
        expect(names, `账号 ${account.login} 绑定了不存在的角色「${role}」`).toContain(role);
      }
    }
  });

  it('登录名唯一', () => {
    const logins = accounts.map((item) => item.login);
    expect(new Set(logins).size).toBe(logins.length);
  });
});
