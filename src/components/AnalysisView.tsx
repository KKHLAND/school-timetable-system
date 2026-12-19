import React, { useMemo, useState } from 'react';
import {
  Sparkles,
  RotateCcw,
  Save,
  FolderOpen,
  History,
  ArrowUpRight,
  Ban,
} from 'lucide-react';
import type { TimetableProject, ScheduleCell } from '../types/timetable';
import { analyzeTimetable } from '../engine/diagnostics';
import { runComciganAutoSolver, DEFAULT_SOLVER_OPTIONS } from '../engine/solver';
import { polishCommonAndQuality } from '../engine/creditSystemAI';

interface Props {
  project: TimetableProject;
  onChange: (next: TimetableProject, pushHistory?: boolean) => void;
  onJumpToEditor: (teacherId?: string, classId?: string) => void;
  onOpenCloudModal: () => void;
  onOpenForbiddenTab: () => void;
}

type SearchConditionKey =
  | 'all'
  | 'unassigned'
  | 'sameTeacherDup'
  | 'sameClassDup'
  | 'over5'
  | 'consec4'
  | 'consec3'
  | 'lunchBridge'
  | 'specialRoom'
  | 'simultaneous';

/**
 * Authentic Comcigan `배정검색 및 조정` 3-Column Screen (`배정검색.hwp`)
 * - Left: ① 검색조건 | 교사(수) + ② 반복/초기화 + ③ 이동금지 무시 옵션 + ④ [자동 조정하여라] + ⑥ 작업저장/열람
 * - Center: ⑧ 교사별 요일 배정 현황표 (월~금 시수, 정상=연두, 금지/문제=빨강·분홍, 마우스 호버 -> ⑨ 연동)
 * - Right: 컴시간 자동작성 가이드 + ⑨ 실시간 호버 연동 선생님 시간표 (클릭 시 배정교시 이동하기로 점프!)
 */
export const AnalysisView: React.FC<Props> = ({
  project,
  onChange,
  onJumpToEditor,
  onOpenCloudModal,
  onOpenForbiddenTab,
}) => {
  const [selectedCondition, setSelectedCondition] = useState<SearchConditionKey>('all');
  const [hoveredTeacherId, setHoveredTeacherId] = useState<string>(project.teachers[0]?.id || '');
  const [repeatCount, setRepeatCount] = useState<number>(2);
  const [ignoreLockedSim, setIgnoreLockedSim] = useState<boolean>(false);
  const [onlyProblemTeachers, setOnlyProblemTeachers] = useState<boolean>(false);
  const [running, setRunning] = useState<boolean>(false);
  const [statusLog, setStatusLog] = useState<string>('');

  const { stats } = useMemo(() => analyzeTimetable(project), [project]);
  const teacherNoMap = useMemo(
    () => new Map(project.teachers.map((t, i) => [t.id, i + 1])),
    [project.teachers]
  );
  const classMap = useMemo(() => new Map(project.classes.map((c) => [c.id, c])), [project.classes]);
  const subjectMap = useMemo(() => new Map(project.subjects.map((s) => [s.id, s])), [project.subjects]);
  const assignMap = useMemo(() => new Map(project.assignments.map((a) => [a.id, a])), [project.assignments]);

  const byTeacherSlot = useMemo(() => {
    const m = new Map<string, ScheduleCell[]>();
    project.schedule.forEach((c) => {
      const k = `${c.teacherId}|${c.day}|${c.period}`;
      const arr = m.get(k) || [];
      arr.push(c);
      m.set(k, arr);
    });
    return m;
  }, [project.schedule]);

  // Compute per-teacher daily counts & condition flags for ① and ⑧
  const teacherMetrics = useMemo(() => {
    const lunchAfter = project.meta.lunchAfterPeriod || 4;
    const reqByT = new Map<string, number>();
    project.assignments.forEach((a) => reqByT.set(a.teacherId, (reqByT.get(a.teacherId) || 0) + a.hours));

    return project.teachers
      .filter((t) => !t.isVirtual)
      .map((t) => {
        const req = reqByT.get(t.id) || 0;
        const cells = project.schedule.filter((c) => c.teacherId === t.id);
        const placed = cells.length;
        const dailyCounts = [0, 1, 2, 3, 4].map(
          (d) => cells.filter((c) => c.day === d).length
        );
        const forbiddenDays = [0, 1, 2, 3, 4].map((d) =>
          [0, 1, 2, 3, 4, 5, 6].every((p) => t.forbiddenSlots.includes(`${d}-${p}`))
        );

        const problemDays = new Set<number>();
        const dupSlots = new Set<string>();
        let hasSameTeacherDup = false;
        let hasOver5 = false;
        let hasConsec4 = false;
        let hasConsec3 = false;
        let hasLunchBridge = false;

        for (let d = 0; d < 5; d++) {
          const dayCells = cells.filter((c) => c.day === d);
          // Same class twice on same day (non-consecutive)
          const byCls = new Map<string, ScheduleCell[]>();
          dayCells.forEach((c) => {
            const arr = byCls.get(c.classId) || [];
            arr.push(c);
            byCls.set(c.classId, arr);
          });
          byCls.forEach((arr) => {
            if (arr.length > 1) {
              const a = assignMap.get(arr[0].assignmentId);
              if (!a || a.consecutive <= 1) {
                hasSameTeacherDup = true;
                problemDays.add(d);
                arr.forEach((x) => dupSlots.add(`${x.day}-${x.period}`));
              }
            }
          });

          const periods = Array.from(new Set(dayCells.map((c) => c.period))).sort((a, b) => a - b);
          if (periods.length > (t.maxDailyHours || 5)) {
            hasOver5 = true;
            if (selectedCondition === 'over5') problemDays.add(d);
          }
          let run = 1;
          let maxRun = periods.length > 0 ? 1 : 0;
          for (let i = 1; i < periods.length; i++) {
            if (periods[i] === periods[i - 1] + 1) {
              run++;
              if (run > maxRun) maxRun = run;
            } else {
              run = 1;
            }
          }
          if (maxRun >= 4) {
            hasConsec4 = true;
            if (selectedCondition === 'consec4') problemDays.add(d);
          }
          if (maxRun === 3) {
            hasConsec3 = true;
            if (selectedCondition === 'consec3') problemDays.add(d);
          }
          if (periods.includes(lunchAfter - 1) && periods.includes(lunchAfter)) {
            hasLunchBridge = true;
            if (selectedCondition === 'lunchBridge') problemDays.add(d);
          }
        }

        const hasUnassigned = placed < req;
        const hasSpecialRoom = project.assignments.some(
          (a) => a.teacherId === t.id && Boolean(a.specialRoomId)
        );
        const hasSim = project.assignments.some(
          (a) => a.teacherId === t.id && Boolean(a.simultaneousGroupId)
        );

        return {
          teacher: t,
          no: teacherNoMap.get(t.id) || 0,
          req,
          placed,
          dailyCounts,
          forbiddenDays,
          problemDays,
          dupSlots,
          hasUnassigned,
          hasSameTeacherDup,
          hasOver5,
          hasConsec4,
          hasConsec3,
          hasLunchBridge,
          hasSpecialRoom,
          hasSim,
          hasAnyIssue: hasUnassigned || hasSameTeacherDup || hasOver5 || hasConsec4,
        };
      });
  }, [project, assignMap, teacherNoMap, selectedCondition]);

  // Daily totals across all teachers for top summary row of ⑧
  const dailyTotals = useMemo(() => {
    return [0, 1, 2, 3, 4].map((d) =>
      teacherMetrics.reduce((sum, tm) => sum + tm.dailyCounts[d], 0)
    );
  }, [teacherMetrics]);

  // ① 검색조건 목록 (exact Comcigan names!)
  const conditionRows: { key: SearchConditionKey; label: string; count: number }[] = useMemo(
    () => [
      {
        key: 'unassigned',
        label: '미배정교사',
        count: teacherMetrics.filter((t) => t.hasUnassigned).length,
      },
      {
        key: 'sameTeacherDup',
        label: '같은과목 같은교사 중복',
        count: teacherMetrics.filter((t) => t.hasSameTeacherDup).length,
      },
      {
        key: 'sameClassDup',
        label: '하드 충돌 (중복/금지)',
        count: stats.errorCount,
      },
      {
        key: 'over5',
        label: '5시간이상 배정교사',
        count: teacherMetrics.filter((t) => t.hasOver5).length,
      },
      {
        key: 'consec4',
        label: '연속 4시간 배정',
        count: teacherMetrics.filter((t) => t.hasConsec4).length,
      },
      {
        key: 'consec3',
        label: '연속 3시간 배정',
        count: teacherMetrics.filter((t) => t.hasConsec3).length,
      },
      {
        key: 'lunchBridge',
        label: '점심시간 전후 연속배정',
        count: teacherMetrics.filter((t) => t.hasLunchBridge).length,
      },
      {
        key: 'specialRoom',
        label: '특별실 배정 검색',
        count: teacherMetrics.filter((t) => t.hasSpecialRoom).length,
      },
      {
        key: 'simultaneous',
        label: '동시수업 배정 검색',
        count: teacherMetrics.filter((t) => t.hasSim).length,
      },
      {
        key: 'all',
        label: '전체시수표 열람',
        count: teacherMetrics.length,
      },
    ],
    [teacherMetrics, stats.errorCount]
  );

  const visibleTeachers = useMemo(() => {
    return teacherMetrics.filter((tm) => {
      if (onlyProblemTeachers && selectedCondition === 'all' && !tm.hasAnyIssue) return false;
      switch (selectedCondition) {
        case 'unassigned':
          return tm.hasUnassigned;
        case 'sameTeacherDup':
          return tm.hasSameTeacherDup;
        case 'over5':
          return tm.hasOver5;
        case 'consec4':
          return tm.hasConsec4;
        case 'consec3':
          return tm.hasConsec3;
        case 'lunchBridge':
          return tm.hasLunchBridge;
        case 'specialRoom':
          return tm.hasSpecialRoom;
        case 'simultaneous':
          return tm.hasSim;
        default:
          return true;
      }
    });
  }, [teacherMetrics, selectedCondition, onlyProblemTeachers]);

  const hoveredMetric =
    teacherMetrics.find((t) => t.teacher.id === hoveredTeacherId) || teacherMetrics[0] || null;

  // ④ [자동 조정하여라] — runs repeatCount passes of fill + quality polishing!
  const handleAutoAdjust = async () => {
    setRunning(true);
    setStatusLog(`자동 조정 실행 중 (${repeatCount}회 반복)...`);
    let current = project;
    for (let r = 0; r < repeatCount; r++) {
      // First fill any unassigned hours cleanly
      const unassignedNow =
        current.assignments.reduce((s, a) => s + a.hours, 0) - current.schedule.length;
      if (unassignedNow > 0) {
        const solved = await runComciganAutoSolver(current, {
          ...DEFAULT_SOLVER_OPTIONS,
          keepLocked: !ignoreLockedSim,
          keepExisting: true,
          optimizePasses: 250,
        });
        current = solved.project;
      }
      // Then polish duplicates, 4 consecutive, lunch bridge, 5-hour load
      const polished = polishCommonAndQuality(current, {
        preferMorningCommon: true,
        passes: 600,
      });
      current = polished.project;
    }
    onChange(current, true);
    setRunning(false);
    const after = analyzeTimetable(current).stats;
    setStatusLog(
      `자동 조정 완료! 배정 ${after.assignedHours}/${after.totalRequiredHours} · 충돌 ${after.errorCount} · 중복 ${after.sameSubjectSameDayCount} · 4연강 ${after.consecutive4Count}`
    );
  };

  // ② [초기화] — reset unlocked schedule & immediately re-solve cleanly
  const handleResetAndRebuild = async () => {
    if (!confirm('이동금지(🔒)되지 않은 배정을 초기화하고 새로 자동 배정하시겠습니까?')) return;
    setRunning(true);
    setStatusLog('배정 초기화 후 새로 자동 작성 중...');
    const res = await runComciganAutoSolver(project, {
      ...DEFAULT_SOLVER_OPTIONS,
      keepLocked: !ignoreLockedSim,
      keepExisting: false,
      optimizePasses: 500,
    });
    const polished = polishCommonAndQuality(res.project, { preferMorningCommon: true, passes: 700 });
    onChange(polished.project, true);
    setRunning(false);
    setStatusLog(`초기화 후 재작성 완료: ${res.assigned}/${res.total}시수 배정`);
  };

  return (
    <div className="flex flex-col gap-2 select-none">
      {/* Header Strip */}
      <div className="bg-[#EEF2F7] border border-slate-300 rounded-lg px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="px-2 py-0.5 rounded bg-blue-700 text-white font-bold text-[11px]">
            배정검색 및 조정
          </span>
          <span className="font-semibold text-slate-700">
            {statusLog ||
              `현재 배정 ${stats.assignedHours}/${stats.totalRequiredHours}시수 · 충돌 ${stats.errorCount}건 · 동일과목 중복 ${stats.sameSubjectSameDayCount}건 · 4연강 ${stats.consecutive4Count}건`}
          </span>
        </div>
        <span className="text-[11px] text-blue-700 font-semibold">
          중앙 교사 행에 마우스를 올리면 우측 하단 ⑨ 시간표가 연동되고, 클릭하면 배정이동 화면으로 바로 열립니다.
        </span>
      </div>

      {/* Main 3-Column Original Comcigan `배정검색` Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5">
        {/* LEFT COLUMN: ① 검색조건 + ②③④⑤⑥ 조정 버튼들 */}
        <div className="lg:col-span-3 flex flex-col gap-2">
          {/* ① 검색조건 | 교사(수) */}
          <div className="bg-white border border-slate-400 rounded-md overflow-hidden shadow-2xs">
            <table className="w-full text-[11px] border-collapse">
              <thead className="bg-[#E2E8F0] text-slate-900">
                <tr>
                  <th className="border-b border-r border-slate-400 py-1.5 px-2 text-left font-bold">
                    검색조건
                  </th>
                  <th className="border-b border-slate-400 py-1.5 px-2 w-12 text-center font-bold">
                    교사
                  </th>
                </tr>
              </thead>
              <tbody>
                {conditionRows.map((row) => {
                  const active = selectedCondition === row.key;
                  const hasWarn =
                    row.key !== 'all' &&
                    row.key !== 'specialRoom' &&
                    row.key !== 'simultaneous' &&
                    row.count > 0;
                  return (
                    <tr
                      key={row.key}
                      onClick={() => setSelectedCondition(row.key)}
                      onDoubleClick={handleAutoAdjust}
                      className={`cursor-pointer transition ${
                        active
                          ? 'bg-[#0078D7] text-white font-bold'
                          : 'hover:bg-blue-50 text-slate-800'
                      }`}
                    >
                      <td className="border-b border-r border-slate-200 py-1 px-2">
                        <span className="mr-1.5">{active ? '☑' : '☐'}</span>
                        {row.label}
                      </td>
                      <td
                        className={`border-b border-slate-200 py-1 px-2 text-center font-bold ${
                          active ? 'text-yellow-200' : hasWarn ? 'text-rose-600' : 'text-slate-600'
                        }`}
                      >
                        {row.count}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* ② 반복 횟수 + 초기화 */}
          <div className="bg-[#ECEFF4] border border-slate-300 rounded-md p-2 space-y-2 text-xs">
            <div className="flex items-center gap-1.5">
              <select
                value={repeatCount}
                onChange={(e) => setRepeatCount(Number(e.target.value))}
                className="flex-1 bg-white border border-slate-400 rounded px-2 py-1 text-xs font-semibold"
              >
                <option value={1}>1 회 반복</option>
                <option value={2}>2 회 반복</option>
                <option value={3}>3 회 반복</option>
                <option value={5}>5 회 반복</option>
              </select>
              <button
                onClick={handleResetAndRebuild}
                disabled={running}
                className="px-3 py-1 bg-white hover:bg-slate-100 border border-slate-400 rounded font-bold text-slate-800"
              >
                초기화
              </button>
            </div>

            {/* ③ 이동금지 무시 옵션 */}
            <label className="flex items-center gap-1.5 bg-[#FFF8B0] border border-amber-400 px-2 py-1 rounded text-[11px] font-bold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={ignoreLockedSim}
                onChange={(e) => setIgnoreLockedSim(e.target.checked)}
              />
              이동금지 무시하고 동시배정하여라
            </label>

            {/* ④ [자동 조정하여라] 대형 버튼 */}
            <button
              onClick={handleAutoAdjust}
              disabled={running}
              className="w-full py-2.5 bg-white hover:bg-blue-50 active:bg-blue-100 disabled:opacity-50 border-2 border-slate-500 rounded-md font-extrabold text-sm text-slate-900 shadow-xs flex items-center justify-center gap-1.5"
            >
              <Sparkles className="w-4 h-4 text-blue-700" />
              {running ? '자동 조정 실행 중...' : '자동 조정하여라'}
            </button>

            {/* ⑤ 문제점만 검색 체크 */}
            <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer px-1">
              <input
                type="checkbox"
                checked={onlyProblemTeachers}
                onChange={(e) => setOnlyProblemTeachers(e.target.checked)}
              />
              문제점 있는 교사만 검색
            </label>

            {/* ⑥ 작업저장 / 작업열람 / 작업기록 열람 */}
            <div className="grid grid-cols-3 gap-1 pt-1">
              <button
                onClick={() => {
                  if (!confirm('잠금(🔒)되지 않은 배정을 모두 지우시겠습니까?')) return;
                  onChange(
                    {
                      ...project,
                      schedule: project.schedule.filter((c) => c.locked),
                      updatedAt: new Date().toISOString(),
                      version: project.version + 1,
                    },
                    true
                  );
                }}
                className="py-1.5 bg-white hover:bg-slate-100 border border-slate-400 rounded text-[11px] font-bold text-slate-800 flex items-center justify-center gap-0.5"
              >
                <RotateCcw className="w-3 h-3" /> 배정초기화
              </button>
              <button
                onClick={onOpenCloudModal}
                className="py-1.5 bg-[#22C55E] hover:bg-emerald-600 text-slate-950 border border-emerald-700 rounded text-[11px] font-extrabold flex items-center justify-center gap-0.5"
              >
                <Save className="w-3 h-3" /> 작업저장
              </button>
              <button
                onClick={onOpenCloudModal}
                className="py-1.5 bg-[#22C55E] hover:bg-emerald-600 text-slate-950 border border-emerald-700 rounded text-[11px] font-extrabold flex items-center justify-center gap-0.5"
              >
                <FolderOpen className="w-3 h-3" /> 작업열람
              </button>
            </div>
            <button
              onClick={onOpenCloudModal}
              className="w-full py-1.5 bg-white hover:bg-slate-100 border border-slate-400 rounded text-[11px] font-bold text-slate-800 flex items-center justify-center gap-1"
            >
              <History className="w-3.5 h-3.5 text-blue-700" /> 작업기록 열람 (스냅샷 복원)
            </button>
          </div>
        </div>

        {/* CENTER COLUMN: ⑧ 교사별 요일 배정 현황표 */}
        <div className="lg:col-span-5 bg-white border border-slate-400 rounded-md overflow-hidden shadow-2xs flex flex-col max-h-[640px]">
          <div className="overflow-auto flex-1">
            <table className="w-full text-[11px] border-collapse">
              <thead className="sticky top-0 z-10 bg-[#E2E8F0] text-slate-900">
                <tr>
                  <th className="border-b border-r border-slate-400 py-1.5 px-2 text-left min-w-[92px]">
                    교사
                  </th>
                  <th className="border-b border-r border-slate-400 py-1.5 px-1 w-11">구분</th>
                  <th className="border-b border-r border-slate-400 py-1.5 px-1 w-12">계</th>
                  {project.meta.days.map((d) => (
                    <th key={d} className="border-b border-r border-slate-400 py-1.5 px-1 w-11">
                      {d}
                    </th>
                  ))}
                </tr>
                {/* 실제배정 요약 행 */}
                <tr className="bg-[#F8FAFC] font-bold text-slate-800">
                  <td className="border-b border-r border-slate-400 py-1 px-2">실제배정</td>
                  <td className="border-b border-r border-slate-400 py-1 px-1 text-center">배정</td>
                  <td className="border-b border-r border-slate-400 py-1 px-1 text-center text-blue-700">
                    {stats.assignedHours}
                  </td>
                  {dailyTotals.map((tot, i) => (
                    <td key={i} className="border-b border-r border-slate-400 py-1 px-1 text-center">
                      {tot}
                    </td>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleTeachers.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-emerald-700 font-bold">
                      해당 검색조건에 해당하는 교사가 없습니다 (0명)
                    </td>
                  </tr>
                ) : (
                  visibleTeachers.map((tm) => {
                    const isHov = hoveredMetric?.teacher.id === tm.teacher.id;
                    return (
                      <tr
                        key={tm.teacher.id}
                        onMouseEnter={() => setHoveredTeacherId(tm.teacher.id)}
                        onClick={() => onJumpToEditor(tm.teacher.id)}
                        className={`cursor-pointer ${
                          isHov ? 'ring-1 ring-inset ring-blue-600' : ''
                        }`}
                      >
                        <td
                          className={`border-b border-r border-slate-300 py-1 px-2 font-bold whitespace-nowrap ${
                            isHov ? 'bg-[#0078D7] text-white' : 'bg-white text-slate-900'
                          }`}
                        >
                          {tm.teacher.name}({tm.no})
                        </td>
                        <td className="border-b border-r border-slate-300 py-1 px-1 text-center bg-slate-50 text-slate-600">
                          배정
                        </td>
                        <td
                          className={`border-b border-r border-slate-300 py-1 px-1 text-center font-bold ${
                            tm.hasUnassigned
                              ? 'bg-rose-100 text-rose-700'
                              : 'bg-white text-slate-800'
                          }`}
                        >
                          {tm.placed}/{tm.req}
                        </td>
                        {tm.dailyCounts.map((cnt, d) => {
                          const isForbDay = tm.forbiddenDays[d];
                          const isProbDay = tm.problemDays.has(d);
                          let bg = 'bg-[#BBF7D0] text-slate-900'; // 원 컴시간 연두색!
                          if (isForbDay) bg = 'bg-[#F87171] text-white font-bold';
                          else if (isProbDay) bg = 'bg-[#FFC0CB] text-rose-950 font-extrabold';
                          else if (cnt === 0) bg = 'bg-slate-50 text-slate-300';
                          return (
                            <td
                              key={d}
                              className={`border-b border-r border-slate-300 py-1 px-1 text-center font-semibold ${bg}`}
                            >
                              {isForbDay ? '금지' : cnt > 0 ? cnt : ''}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* RIGHT COLUMN: 자동작성 정석 가이드 + ⑨ 실시간 호버 연동 선생님 시간표 */}
        <div className="lg:col-span-4 flex flex-col gap-2.5">
          {/* 원 컴시간 가이드 박스 */}
          <div className="bg-[#FFFFF0] border border-slate-400 rounded-md p-3 text-[11px] leading-relaxed text-slate-800 space-y-1.5 shadow-2xs">
            <div className="font-extrabold text-xs text-slate-900">
              ■ 자동으로 시간표를 잘 작성하려면
            </div>
            <div>
              1. <strong>특별작업</strong>에서 배정금지, 연속수업, 동시수업(고교학점제), 특별실 배정 등 시간표 작성 조건을 입력합니다.
            </div>
            <div>
              2. 배정검색에서 <strong className="bg-yellow-200 px-1">[자동 조정하여라]</strong>를 여러 번 클릭하여 자동으로 시간표를 조정합니다.
            </div>
            <div>
              3. 검색조건에서 <strong className="bg-yellow-200 px-1">문제 있는 항목을 클릭·더블클릭</strong>하여 해당 교사들을 확인하고 자동 조정합니다.
            </div>
            <div>
              4. 중앙 표의 교사에 마우스를 올리면 아래 <strong>⑨ 시간표</strong>가 즉시 표시되며, 클릭하면 <strong>배정교시 이동하기</strong> 화면으로 바로 넘어갑니다.
            </div>
            <div className="text-rose-700 font-semibold">
              ● 가능하면 이동금지/배정금지 사용을 최소화하면 배정률이 높아집니다.
            </div>
          </div>

          {/* ⑨ 실시간 호버 연동 교사 시간표 */}
          {hoveredMetric && (
            <div
              onClick={() => onJumpToEditor(hoveredMetric.teacher.id)}
              className="bg-white border border-slate-400 rounded-md overflow-hidden shadow-2xs cursor-pointer hover:ring-2 hover:ring-blue-500 transition"
              title="클릭하여 배정교시 이동하기 화면에서 이 교사 시간표 수정"
            >
              <div className="bg-[#E2E8F0] border-b border-slate-400 px-2.5 py-1.5 flex items-center justify-between text-xs">
                <span className="font-extrabold text-slate-900">
                  {hoveredMetric.teacher.name}({hoveredMetric.no}) 선생님 시간표
                </span>
                <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-blue-700">
                  클릭해 수정 <ArrowUpRight className="w-3 h-3" />
                </span>
              </div>
              <table className="w-full text-[11px] border-collapse table-fixed">
                <thead>
                  <tr className="bg-[#F8FAFC] text-slate-800">
                    <th className="border-b border-r border-slate-400 py-1 w-9">교시</th>
                    {project.meta.days.map((d) => (
                      <th key={d} className="border-b border-r border-slate-400 py-1">
                        {d}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[0, 1, 2, 3, 4, 5, 6].map((p) => (
                    <tr key={p}>
                      <td className="border-b border-r border-slate-400 py-1 text-center font-bold bg-[#F8FAFC]">
                        {p + 1}
                      </td>
                      {project.meta.days.map((_, d) => {
                        const cell = (byTeacherSlot.get(`${hoveredMetric.teacher.id}|${d}|${p}`) || [])[0];
                        const isForb = hoveredMetric.teacher.forbiddenSlots.includes(`${d}-${p}`);
                        const isDup = hoveredMetric.dupSlots.has(`${d}-${p}`);
                        let bg = 'bg-white';
                        if (isDup) bg = 'bg-[#FFC0CB] text-rose-950 font-bold';
                        else if (cell?.locked) bg = 'bg-[#FFFF00] font-bold';
                        else if (isForb) bg = 'bg-slate-100 text-rose-600 font-bold';
                        return (
                          <td
                            key={d}
                            className={`border-b border-r border-slate-400 px-0.5 py-1 text-center truncate h-7 ${bg}`}
                          >
                            {cell
                              ? `${classMap.get(cell.classId)?.name || cell.classId}${subjectMap.get(cell.subjectId)?.shortName || ''}`
                              : isForb
                              ? 'X'
                              : ''}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* ⑦ 하단 임시금지 교사목록 바로가기 */}
          <div className="flex items-center gap-2">
            <button
              onClick={onOpenForbiddenTab}
              className="flex-1 py-2 bg-white hover:bg-amber-50 border border-slate-400 rounded-md text-xs font-bold text-slate-800 flex items-center justify-center gap-1.5"
            >
              <Ban className="w-3.5 h-3.5 text-amber-600" />
              임시금지 교사목록 ({project.teachers.filter((t) => t.forbiddenSlots.length > 0).length}명)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
