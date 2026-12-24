<script setup lang="ts">
/**
 * IDEA / VS Code 风格的双栏代码对照。
 *
 * 不依赖重量级编辑器：把修改前后文本按行做 LCS 对齐，再把连续删除与新增按行号配对成左右两列。
 * 适合 Review 场景（只读、高亮增删、折叠未变化区间、行号对齐、并排/行内切换）。
 */
import { computed, ref, watch } from 'vue';
import type { WorkspaceCodeFileDiffView } from '@/api/controlplane/types';

const props = withDefaults(defineProps<{
  diff: WorkspaceCodeFileDiffView;
  mode?: 'split' | 'inline';
  ignoreWhitespace?: boolean;
}>(), {
  mode: 'split',
  ignoreWhitespace: false,
});

const COLLAPSE_MIN = 12;
const COLLAPSE_KEEP = 3;
const DP_LIMIT = 1_500_000;

interface SideLine {
  no: number;
  text: string;
  kind: 'same' | 'add' | 'del';
}

interface DiffRow {
  kind: 'line' | 'collapsed';
  left?: SideLine;
  right?: SideLine;
  hunk?: number;
  hiddenCount?: number;
}

type RawRow = Omit<DiffRow, 'hiddenCount'> & { equalRun?: boolean };

const expandedHunks = ref<Set<number>>(new Set());
watch(() => [props.diff.repo, props.diff.path, props.diff.runId], () => {
  expandedHunks.value = new Set();
});

const oldLines = computed(() => splitLines(props.diff.oldContent));
const newLines = computed(() => splitLines(props.diff.newContent));

const rawRows = computed<RawRow[]>(() => buildRows(
  oldLines.value,
  newLines.value,
  props.ignoreWhitespace,
));

const rows = computed<DiffRow[]>(() => {
  const result: DiffRow[] = [];
  let hunkSeq = 0;
  let i = 0;
  while (i < rawRows.value.length) {
    if (!rawRows.value[i].equalRun) {
      result.push(strip(rawRows.value[i]));
      i += 1;
      continue;
    }
    let end = i;
    while (end < rawRows.value.length && rawRows.value[end].equalRun) end += 1;
    const run = rawRows.value.slice(i, end);
    if (run.length <= COLLAPSE_MIN) {
      result.push(...run.map(strip));
    } else {
      const hunkId = ++hunkSeq;
      if (expandedHunks.value.has(hunkId)) {
        result.push(...run.map((row) => ({ ...strip(row), hunk: hunkId })));
      } else {
        result.push(...run.slice(0, COLLAPSE_KEEP).map(strip));
        result.push({
          kind: 'collapsed',
          hunk: hunkId,
          hiddenCount: run.length - COLLAPSE_KEEP * 2,
        });
        result.push(...run.slice(run.length - COLLAPSE_KEEP).map(strip));
      }
    }
    i = end;
  }
  return result;
});

function strip(row: RawRow): DiffRow {
  const { equalRun: _equalRun, ...rest } = row;
  return rest;
}

function toggleHunk(hunkId: number | undefined): void {
  if (!hunkId) return;
  const next = new Set(expandedHunks.value);
  if (next.has(hunkId)) next.delete(hunkId);
  else next.add(hunkId);
  expandedHunks.value = next;
}

function splitLines(text: string): string[] {
  if (!text) return [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function buildRows(oldText: string[], newText: string[], ignoreWs: boolean): RawRow[] {
  const a = oldText.map((line) => normalize(line, ignoreWs));
  const b = newText.map((line) => normalize(line, ignoreWs));
  const ops = diffOps(a, b);
  const result: RawRow[] = [];
  let leftNo = 0;
  let rightNo = 0;
  let i = 0;
  while (i < ops.length) {
    if (ops[i].type === 'equal') {
      leftNo += 1;
      rightNo += 1;
      result.push({
        kind: 'line',
        equalRun: true,
        left: { no: leftNo, text: oldText[leftNo - 1] ?? '', kind: 'same' },
        right: { no: rightNo, text: newText[rightNo - 1] ?? '', kind: 'same' },
      });
      i += 1;
      continue;
    }
    const dels: string[] = [];
    const adds: string[] = [];
    while (i < ops.length && ops[i].type !== 'equal') {
      if (ops[i].type === 'del') dels.push(ops[i].text);
      else adds.push(ops[i].text);
      i += 1;
    }
    const count = Math.max(dels.length, adds.length);
    for (let k = 0; k < count; k += 1) {
      const left = k < dels.length
        ? { no: ++leftNo, text: oldText[leftNo - 1] ?? '', kind: 'del' as const }
        : undefined;
      const right = k < adds.length
        ? { no: ++rightNo, text: newText[rightNo - 1] ?? '', kind: 'add' as const }
        : undefined;
      result.push({ kind: 'line', left, right });
    }
  }
  return result;
}

function normalize(line: string, ignoreWs: boolean): string {
  return ignoreWs ? line.replace(/\s+/g, ' ').trim() : line;
}

interface Op {
  type: 'equal' | 'del' | 'add';
  text: string;
}

/** 先裁掉公共前后缀，再对中间段做 LCS；过大文件退化为整段删除 + 新增，避免内存爆炸。 */
function diffOps(a: string[], b: string[]): Op[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const ops: Op[] = [];
  for (let i = 0; i < start; i += 1) ops.push({ type: 'equal', text: a[i] });
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  if (midA.length * midB.length > DP_LIMIT) {
    for (const text of midA) ops.push({ type: 'del', text });
    for (const text of midB) ops.push({ type: 'add', text });
  } else {
    const n = midA.length;
    const m = midB.length;
    const width = m + 1;
    const dp = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) {
        dp[i * width + j] = midA[i] === midB[j]
          ? dp[(i + 1) * width + j + 1] + 1
          : Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (midA[i] === midB[j]) {
        ops.push({ type: 'equal', text: midA[i] });
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) {
        ops.push({ type: 'del', text: midA[i] });
        i += 1;
      } else {
        ops.push({ type: 'add', text: midB[j] });
        j += 1;
      }
    }
    while (i < n) ops.push({ type: 'del', text: midA[i++] });
    while (j < m) ops.push({ type: 'add', text: midB[j++] });
  }
  for (let i = endA; i < a.length; i += 1) ops.push({ type: 'equal', text: a[i] });
  return ops;
}
</script>

<template>
  <div class="diff">
    <div v-if="diff.binary" class="diff__notice">
      二进制文件，无法展示文本对照。{{ diff.truncated ? '内容超过读取上限。' : '' }}
    </div>
    <template v-else>
      <div v-if="diff.truncated" class="diff__notice diff__notice--warn">
        文件超过单次读取上限，以下仅展示已读取的部分。
      </div>
      <div class="diff__scroll">
        <table v-if="mode === 'split'" class="diff-table diff-table--split">
          <thead>
            <tr>
              <th class="gutter" />
              <th>修改前 <span v-if="diff.oldPath" class="path-hint">{{ diff.oldPath }}</span></th>
              <th class="gutter" />
              <th>修改后 <span class="path-hint">{{ diff.path }}</span></th>
            </tr>
          </thead>
          <tbody>
            <template v-for="(row, index) in rows" :key="index">
              <tr v-if="row.kind === 'collapsed'" class="collapsed-row">
                <td colspan="4">
                  <button type="button" @click="toggleHunk(row.hunk)">
                    展开 {{ row.hiddenCount }} 行未变化内容
                  </button>
                </td>
              </tr>
              <tr v-else class="line-row">
                <td class="gutter">{{ row.left?.no ?? '' }}</td>
                <td class="code" :class="row.left ? `code--${row.left.kind}` : 'code--empty'">
                  <span class="sign">{{ row.left?.kind === 'del' ? '-' : ' ' }}</span>{{ row.left?.text ?? '' }}
                </td>
                <td class="gutter">{{ row.right?.no ?? '' }}</td>
                <td class="code" :class="row.right ? `code--${row.right.kind}` : 'code--empty'">
                  <span class="sign">{{ row.right?.kind === 'add' ? '+' : ' ' }}</span>{{ row.right?.text ?? '' }}
                </td>
              </tr>
            </template>
          </tbody>
        </table>

        <table v-else class="diff-table diff-table--inline">
          <tbody>
            <template v-for="(row, index) in rows" :key="index">
              <tr v-if="row.kind === 'collapsed'" class="collapsed-row">
                <td colspan="3">
                  <button type="button" @click="toggleHunk(row.hunk)">
                    展开 {{ row.hiddenCount }} 行未变化内容
                  </button>
                </td>
              </tr>
              <template v-else>
                <tr v-if="row.left" class="line-row">
                  <td class="gutter">{{ row.left.no }}</td>
                  <td class="gutter sign-cell">{{ row.left.kind === 'del' ? '-' : '' }}</td>
                  <td class="code" :class="`code--${row.left.kind}`">{{ row.left.text }}</td>
                </tr>
                <tr v-if="row.right" class="line-row">
                  <td class="gutter">{{ row.right.no }}</td>
                  <td class="gutter sign-cell">{{ row.right.kind === 'add' ? '+' : '' }}</td>
                  <td class="code" :class="`code--${row.right.kind}`">{{ row.right.text }}</td>
                </tr>
              </template>
            </template>
          </tbody>
        </table>

        <div v-if="!rows.length" class="diff__empty">两边内容一致（或均为空文件）</div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.diff {
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
  overflow: hidden;
  background: var(--panel);
}
.diff__scroll {
  max-height: calc(100vh - 260px);
  min-height: 220px;
  overflow: auto;
}
.diff-table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  font-family: var(--mono);
  font-size: 12.5px;
  line-height: 1.65;
}
.diff-table--split {
  min-width: 920px;
}
.diff-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  padding: 8px 12px;
  text-align: left;
  font-family: var(--font, inherit);
  font-size: 12px;
  font-weight: 600;
  color: var(--t2);
  background: var(--bg);
  border-bottom: 1px solid var(--bd);
}
.diff-table th:first-child,
.diff-table td.gutter {
  width: 52px;
  min-width: 52px;
  text-align: right;
  color: var(--t3);
  user-select: none;
}
.diff-table--inline th:first-child {
  width: 52px;
}
.diff-table td {
  padding: 0 10px;
  vertical-align: top;
}
.gutter {
  padding: 0 8px !important;
  background: var(--bg);
  border-right: 1px solid var(--bd);
  font-variant-numeric: tabular-nums;
  font-size: 12px;
}
.sign-cell {
  width: 22px;
  min-width: 22px;
  padding: 0 4px !important;
  text-align: center !important;
}
.code {
  position: relative;
  padding-left: 20px !important;
  white-space: pre;
  overflow: visible;
  color: var(--t1);
}
.sign {
  position: absolute;
  left: 6px;
  color: var(--t3);
  user-select: none;
}
.code--same {
  background: transparent;
}
.code--empty {
  background: repeating-linear-gradient(
    135deg,
    transparent,
    transparent 5px,
    color-mix(in srgb, var(--bd) 35%, transparent) 5px,
    color-mix(in srgb, var(--bd) 35%, transparent) 6px
  );
}
.code--del {
  background: #ffebe9;
  color: #82071e;
}
.code--add {
  background: #e6ffec;
  color: #116329;
}
.code--del .sign {
  color: #cf222e;
}
.code--add .sign {
  color: #1a7f37;
}
.collapsed-row td {
  padding: 4px 12px !important;
  background: color-mix(in srgb, var(--pri) 6%, var(--bg));
  text-align: center;
}
.collapsed-row button {
  border: 0;
  background: transparent;
  color: var(--pri);
  font-size: 12px;
  cursor: pointer;
}
.collapsed-row button:hover {
  text-decoration: underline;
}
.path-hint {
  margin-left: 8px;
  font-weight: 400;
  color: var(--t3);
}
.diff__notice {
  padding: 10px 14px;
  font-size: 12.5px;
  color: var(--t2);
  background: var(--bg);
  border-bottom: 1px solid var(--bd);
}
.diff__notice--warn {
  color: #8a5a00;
  background: #fff8e1;
}
.diff__empty {
  padding: 28px;
  text-align: center;
  color: var(--t3);
  font-size: 13px;
}
</style>
