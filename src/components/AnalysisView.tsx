import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  XCircle,
  Info,
  CheckCircle2,
  ArrowUpRight,
} from 'lucide-react';
import type { TimetableProject, DiagnosticIssue } from '../types/timetable';
import { analyzeTimetable } from '../engine/diagnostics';

interface Props {
  project: TimetableProject;
  onJumpToEditor: (teacherId?: string, classId?: string) => void;
}

export const AnalysisView: React.FC<Props> = ({ project, onJumpToEditor }) => {
  const { issues, stats } = useMemo(() => analyzeTimetable(project), [project]);
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');

  const categories = useMemo(() => {
    const m = new Map<string, number>();
    issues.forEach((i) => m.set(i.category, (m.get(i.category) || 0) + 1));
    return Array.from(m.entries());
  }, [issues]);

  const filteredIssues = useMemo(
    () =>
      categoryFilter === 'ALL'
        ? issues
        : issues.filter((i) => i.category === categoryFilter),
    [issues, categoryFilter]
  );

  const assignRate =
    stats.totalRequiredHours > 0
      ? Math.round((stats.assignedHours / stats.totalRequiredHours) * 1000) / 10
      : 0;

  return (
    <div className="space-y-4">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div className="text-xs text-slate-500 font-medium">전체 배정률</div>
          <div className="text-2xl font-extrabold text-indigo-600 mt-1">{assignRate}%</div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {stats.assignedHours} / {stats.totalRequiredHours}시수
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div className="text-xs text-slate-500 font-medium">하드 충돌 (중복/금지)</div>
          <div
            className={`text-2xl font-extrabold mt-1 ${
              stats.errorCount === 0 ? 'text-emerald-600' : 'text-rose-600'
            }`}
          >
            {stats.errorCount}건
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">0건이 정상</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div className="text-xs text-slate-500 font-medium">미배정 시수</div>
          <div
            className={`text-2xl font-extrabold mt-1 ${
              stats.unassignedHours === 0 ? 'text-emerald-600' : 'text-amber-600'
            }`}
          >
            {stats.unassignedHours}시간
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">미배정도구 확인</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div className="text-xs text-slate-500 font-medium">동일과목 같은요일</div>
          <div className="text-2xl font-extrabold text-slate-800 mt-1">
            {stats.sameSubjectSameDayCount}건
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">`z_요일별동일과목`</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div className="text-xs text-slate-500 font-medium">일일 5시수 초과 / 4연강</div>
          <div className="text-2xl font-extrabold text-slate-800 mt-1">
            {stats.over5HoursCount} / {stats.consecutive4Count}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">`AI_5시간` 검사</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div className="text-xs text-slate-500 font-medium">점심 전후 연강</div>
          <div className="text-2xl font-extrabold text-slate-800 mt-1">
            {stats.lunchBridgeCount}건
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">`AI_점심시간` 검사</div>
        </div>
      </div>

      {/* Diagnostic List */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold text-sm text-slate-800">
            컴시간 정밀 분석 리포트 (`분석도구` / `배정문제점_열람`)
          </h3>
          <div className="flex flex-wrap gap-1.5">
            <button
              onClick={() => setCategoryFilter('ALL')}
              className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
                categoryFilter === 'ALL'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
              }`}
            >
              전체 ({issues.length})
            </button>
            {categories.map(([cat, cnt]) => (
              <button
                key={cat}
                onClick={() => setCategoryFilter(cat)}
                className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
                  categoryFilter === cat
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                }`}
              >
                {cat} ({cnt})
              </button>
            ))}
          </div>
        </div>

        <div className="divide-y divide-slate-100 max-h-[520px] overflow-auto">
          {filteredIssues.length === 0 ? (
            <div className="py-12 text-center text-emerald-700">
              <CheckCircle2 className="w-10 h-10 mx-auto mb-2 text-emerald-500" />
              <div className="font-bold">검출된 문제점이 없습니다!</div>
            </div>
          ) : (
            filteredIssues.slice(0, 200).map((issue: DiagnosticIssue) => (
              <div
                key={issue.id}
                className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50 text-sm"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {issue.severity === 'error' ? (
                    <XCircle className="w-4 h-4 text-rose-500 shrink-0" />
                  ) : issue.severity === 'warning' ? (
                    <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                  ) : (
                    <Info className="w-4 h-4 text-sky-500 shrink-0" />
                  )}
                  <span className="text-xs font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700 shrink-0">
                    {issue.category}
                  </span>
                  <span className="text-slate-700 truncate">{issue.message}</span>
                </div>
                {(issue.teacherId || issue.classId) && (
                  <button
                    onClick={() => onJumpToEditor(issue.teacherId, issue.classId)}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 shrink-0"
                  >
                    이동 <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
