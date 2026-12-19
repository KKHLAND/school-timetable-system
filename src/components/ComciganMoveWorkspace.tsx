import React, { useState, useMemo, useEffect } from 'react';
import {
  Lock,
  Unlock,
  Trash2,
  Ban,
  ArrowRight,
  AlertTriangle,
  CheckCircle2,
  X,
} from 'lucide-react';
import type {
  TimetableProject,
  ScheduleCell,
  UnassignedUnit,
} from '../types/timetable';
import { getUnassignedUnits, getGradeMaxPeriod } from '../engine/diagnostics';
import {
  placeUnassignedUnitAt,
  removeCellBundle,
  toggleCellBundleLock,
  toggleTeacherForbiddenSlot,
  getLinkedBundle,
} from '../engine/moveEngine';
import {
  computeKempeChainMove,
  executeKempeChainPlan,
  executeDeleteTargetAndMove,
  forcePlaceUnassignedUnit,
  type KempeChainPlan,
} from '../engine/kempeChain';

interface Props {
  project: TimetableProject;
  onChange: (next: TimetableProject, pushHistory?: boolean) => void;
  focusTeacherId?: string;
  focusClassId?: string;
}

interface ContextMenuState {
  x: number;
  y: number;
  teacherId: string;
  day: number;
  period: number;
  cell?: ScheduleCell;
}

export const ComciganMoveWorkspace: React.FC<Props> = ({
  project,
  onChange,
  focusTeacherId,
  focusClassId,
}) => {
  // ① 작업교사, ③ 시수표 선택 학급 -> ④ 학급시간표, ⑤ 임시교사(④ 호버 시 연동)
  const [workTeacherId, setWorkTeacherId] = useState<string>(
    focusTeacherId || project.teachers[0]?.id || ''
  );
  const [selectedClassId, setSelectedClassId] = useState<string>(
    focusClassId || project.classes[0]?.id || ''
  );
  const [tempTeacherId, setTempTeacherId] = useState<string>('');
  const [tempHighlightSlot, setTempHighlightSlot] = useState<string | null>(null);

  // 이동 모드 상태: ①번 선택된 셀 -> ②번 호버 교시 -> ③번 실시간 연쇄이동 비교표
  const [movingCellId, setMovingCellId] = useState<string | null>(null);
  const [hoverTargetSlot, setHoverTargetSlot] = useState<{ day: number; period: number } | null>(
    null
  );
  const [selectedUnassigned, setSelectedUnassigned] = useState<UnassignedUnit | null>(null);

  // 원 컴시간 색상 표시 체크박스 & 이동방법 라디오
  const [colorFlags, setColorFlags] = useState({
    assignedClass: true, // 배정학급 (하늘색)
    tempForbidden: true, // 임시금지 (파랑/X)
    beforeMove: true, // 이동전교시 (청보라)
    afterMove: true, // 이동후교시 (형광초록/노랑)
    duplicate: true, // 중복교시 (분홍색)
    attribute: true, // 속성표시 (주황/노랑)
  });
  const [moveMethod, setMoveMethod] = useState<'chain' | 'optimal'>('chain');

  // 연쇄 이동시 문제점 모달 (`01_BIN0001.png`)
  const [problemModal, setProblemModal] = useState<{
    cell: ScheduleCell;
    plan: KempeChainPlan;
    option: 'chain' | 'delete-target';
  } | null>(null);

  // 수동배정 시 무조건 삭제하고 배정 확인창
  const [forcePlacePrompt, setForcePlacePrompt] = useState<{
    unit: UnassignedUnit;
    day: number;
    period: number;
    existingDesc: string;
  } | null>(null);

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [statusNotice, setStatusNotice] = useState<string>('');
  const [hideVirtual, setHideVirtual] = useState<boolean>(true);

  useEffect(() => {
    if (focusTeacherId) setWorkTeacherId(focusTeacherId);
  }, [focusTeacherId]);
  useEffect(() => {
    if (focusClassId) setSelectedClassId(focusClassId);
  }, [focusClassId]);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [contextMenu]);

  const teacherMap = useMemo(() => new Map(project.teachers.map((t) => [t.id, t])), [project.teachers]);
  const teacherNoMap = useMemo(
    () => new Map(project.teachers.map((t, i) => [t.id, i + 1])),
    [project.teachers]
  );
  const classMap = useMemo(() => new Map(project.classes.map((c) => [c.id, c])), [project.classes]);
  const subjectMap = useMemo(() => new Map(project.subjects.map((s) => [s.id, s])), [project.subjects]);
  const assignMap = useMemo(() => new Map(project.assignments.map((a) => [a.id, a])), [project.assignments]);

  const unassignedUnits = useMemo(() => getUnassignedUnits(project), [project]);

  const workTeacher = teacherMap.get(workTeacherId) || project.teachers[0] || null;
  const activeClass = classMap.get(selectedClassId) || project.classes[0] || null;
  const tempTeacher = tempTeacherId ? teacherMap.get(tempTeacherId) || null : null;

  const movingCell = useMemo(
    () => (movingCellId ? project.schedule.find((c) => c.id === movingCellId) || null : null),
    [project.schedule, movingCellId]
  );

  // Keyboard shortcuts: Esc to cancel move mode, Delete to delete selected cell
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') {
        setMovingCellId(null);
        setHoverTargetSlot(null);
        setSelectedUnassigned(null);
        setProblemModal(null);
        setForcePlacePrompt(null);
        setContextMenu(null);
      } else if (e.key === 'Delete' && movingCell) {
        e.preventDefault();
        onChange(removeCellBundle(project, movingCell), true);
        setMovingCellId(null);
        setHoverTargetSlot(null);
        setStatusNotice('선택된 교시를 배정삭제(미배정 이동)했습니다.');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [movingCell, project, onChange]);

  // Index schedules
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

  const byClassSlot = useMemo(() => {
    const m = new Map<string, ScheduleCell[]>();
    project.schedule.forEach((c) => {
      const k = `${c.classId}|${c.day}|${c.period}`;
      const arr = m.get(k) || [];
      arr.push(c);
      m.set(k, arr);
    });
    return m;
  }, [project.schedule]);

  // ③ 교사 시수표 rows for workTeacher
  const workTeacherAssignments = useMemo(() => {
    if (!workTeacher) return [];
    const placedByAid = new Map<string, number>();
    project.schedule
      .filter((c) => c.teacherId === workTeacher.id)
      .forEach((c) => placedByAid.set(c.assignmentId, (placedByAid.get(c.assignmentId) || 0) + 1));

    return project.assignments
      .filter((a) => a.teacherId === workTeacher.id)
      .map((a) => {
        const cls = classMap.get(a.classId);
        const subj = subjectMap.get(a.subjectId);
        const placed = placedByAid.get(a.id) || 0;
        return {
          assignment: a,
          subjectShort: subj?.shortName || '',
          grade: cls?.grade || 1,
          className: cls?.shortName || a.classId,
          classFullName: cls?.name || a.classId,
          unassigned: Math.max(0, a.hours - placed),
          total: a.hours,
        };
      });
  }, [workTeacher, project.assignments, project.schedule, classMap, subjectMap]);

  // Ensure selectedClassId belongs to workTeacher when switching teacher if possible
  const selectTeacher = (tid: string, preferClassId?: string) => {
    setWorkTeacherId(tid);
    setMovingCellId(null);
    setHoverTargetSlot(null);
    if (preferClassId) {
      setSelectedClassId(preferClassId);
    } else {
      const firstAssign = project.assignments.find((a) => a.teacherId === tid);
      if (firstAssign) setSelectedClassId(firstAssign.classId);
    }
  };

  // Detect same-day duplicate class slots for any teacher (분홍색 중복교시)
  const getTeacherDuplicateSlots = (tid: string): Set<string> => {
    const dups = new Set<string>();
    for (let d = 0; d < project.meta.days.length; d++) {
      const dayCells = project.schedule.filter((c) => c.teacherId === tid && c.day === d);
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
            arr.forEach((x) => dups.add(`${x.day}-${x.period}`));
          }
        }
      });
    }
    return dups;
  };

  const workTeacherDups = useMemo(
    () => (workTeacher ? getTeacherDuplicateSlots(workTeacher.id) : new Set<string>()),
    [workTeacher, project.schedule]
  );

  // Live Kempe Chain preview whenever movingCell + hoverTargetSlot are active!
  const liveChainPlan: KempeChainPlan | null = useMemo(() => {
    if (!movingCell || !hoverTargetSlot) return null;
    if (
      movingCell.day === hoverTargetSlot.day &&
      movingCell.period === hoverTargetSlot.period
    ) {
      return null;
    }
    return computeKempeChainMove(project, movingCell, hoverTargetSlot.day, hoverTargetSlot.period);
  }, [project, movingCell, hoverTargetSlot]);

  // Helper: check if unassigned unit can be cleanly placed at (d, p)
  const canPlaceUnassignedClean = (unit: UnassignedUnit, d: number, p: number): boolean => {
    const cls = classMap.get(unit.classId);
    if (p >= getGradeMaxPeriod(project, cls?.grade || 1, d)) return false;
    const t = teacherMap.get(unit.teacherId);
    if (t?.forbiddenSlots.includes(`${d}-${p}`)) return false;
    if (!t?.isVirtual && (byTeacherSlot.get(`${unit.teacherId}|${d}|${p}`) || []).length > 0) return false;
    if ((byClassSlot.get(`${unit.classId}|${d}|${p}`) || []).length > 0) return false;
    return true;
  };

  // Click handler on ① 작업교사 시간표 cell
  const handleWorkGridClick = (day: number, period: number, cell?: ScheduleCell) => {
    if (!workTeacher) return;

    // A. Placing selected unassigned item (② 미배정 시수 선택 중)
    if (selectedUnassigned && selectedUnassigned.teacherId === workTeacher.id) {
      if (canPlaceUnassignedClean(selectedUnassigned, day, period)) {
        const next = placeUnassignedUnitAt(project, selectedUnassigned, day, period);
        onChange(next, true);
        setStatusNotice(
          `배정 완료: ${classMap.get(selectedUnassigned.classId)?.name}${subjectMap.get(selectedUnassigned.subjectId)?.shortName} → ${project.meta.days[day]}${period + 1}교시`
        );
        if (selectedUnassigned.remainingHours <= 1) setSelectedUnassigned(null);
        else
          setSelectedUnassigned({
            ...selectedUnassigned,
            remainingHours: selectedUnassigned.remainingHours - 1,
          });
      } else {
        // Check if occupied -> offer Comcigan's iconic "무조건 삭제하고 배정할까요?"
        const occTeacher = byTeacherSlot.get(`${workTeacher.id}|${day}|${period}`) || [];
        const occClass = byClassSlot.get(`${selectedUnassigned.classId}|${day}|${period}`) || [];
        const blockers = [...occTeacher, ...occClass];
        if (blockers.length > 0) {
          const desc = blockers
            .map(
              (b) =>
                `${classMap.get(b.classId)?.name}${subjectMap.get(b.subjectId)?.shortName}(${teacherMap.get(b.teacherId)?.name})`
            )
            .join(', ');
          setForcePlacePrompt({ unit: selectedUnassigned, day, period, existingDesc: desc });
        } else {
          setStatusNotice('배정금지 교시이거나 해당 학년 최대 교시를 초과했습니다.');
        }
      }
      return;
    }

    // B. Already in Move Mode (①번 교시 선택됨 -> ②번 교시 클릭하여 이동 실행!)
    if (movingCell) {
      // Clicking the same cell cancels Move Mode (`이동할 교시 표시를 해제하려면 ①번 부분을 다시한번 클릭한다`)
      if (movingCell.day === day && movingCell.period === period) {
        setMovingCellId(null);
        setHoverTargetSlot(null);
        return;
      }

      const plan = computeKempeChainMove(project, movingCell, day, period);
      // If completely clean (no hard block AND no soft problem) -> execute immediately!
      if (!plan.hasHardBlock && !plan.hasSoftProblems) {
        const next = executeKempeChainPlan(project, plan);
        onChange(next, true);
        setStatusNotice(`이동 완료! ${plan.summary}`);
        setMovingCellId(null);
        setHoverTargetSlot(null);
      } else {
        // Open authentic Comcigan `연쇄 이동시 문제점` modal (`01_BIN0001.png`)!
        setProblemModal({
          cell: movingCell,
          plan,
          option: plan.canChainExecute ? 'chain' : 'delete-target',
        });
      }
      return;
    }

    // C. Enter Move Mode by selecting cell ①
    if (cell) {
      setMovingCellId(cell.id);
      setSelectedClassId(cell.classId);
      setSelectedUnassigned(null);
      setHoverTargetSlot(null);
      const bundle = getLinkedBundle(project, cell);
      setStatusNotice(
        `① 이동할 교시 선택: ${project.meta.days[day]}${period + 1}교시 ${classMap.get(cell.classId)?.name}${subjectMap.get(cell.subjectId)?.shortName}${
          bundle.length > 1 ? ` (동시수업 ${bundle.length}학급 연동)` : ''
        } — 이동할 교시 위에 마우스를 올리면 하단에 ③ 연쇄이동표가 표시됩니다.`
      );
    }
  };

  // Teacher list for ⑥ 우하단 교사목록
  const teacherDirectory = useMemo(() => {
    const unByT = new Map<string, number>();
    unassignedUnits.forEach((u) => unByT.set(u.teacherId, (unByT.get(u.teacherId) || 0) + u.remainingHours));
    const hrsByT = new Map<string, number>();
    const subjsByT = new Map<string, Set<string>>();
    project.assignments.forEach((a) => {
      hrsByT.set(a.teacherId, (hrsByT.get(a.teacherId) || 0) + a.hours);
      const s = subjectMap.get(a.subjectId)?.shortName;
      if (s) {
        const set = subjsByT.get(a.teacherId) || new Set<string>();
        set.add(s);
        subjsByT.set(a.teacherId, set);
      }
    });

    return project.teachers
      .filter((t) => !hideVirtual || !t.isVirtual)
      .map((t) => ({
        teacher: t,
        no: teacherNoMap.get(t.id) || 0,
        totalHours: hrsByT.get(t.id) || 0,
        unassigned: unByT.get(t.id) || 0,
        subjects: Array.from(subjsByT.get(t.id) || []).slice(0, 3).join(' '),
      }));
  }, [project.teachers, project.assignments, unassignedUnits, hideVirtual, teacherNoMap, subjectMap]);

  // Render the iconic ③번 연쇄이동 비교표 (used BOTH live in bottom area AND inside `연쇄 이동시 문제점` modal!)
  const renderChainComparisonTable = (plan: KempeChainPlan) => {
    const daysToShow =
      plan.fromDay === plan.toDay ? [plan.fromDay] : [plan.fromDay, plan.toDay];
    const rowByTid = new Map(plan.teacherRows.map((r) => [r.teacherId, r]));

    return (
      <div className="overflow-auto bg-white border border-slate-400 shadow-inner h-full">
        <table className="text-[11px] border-collapse">
          <thead className="sticky top-0 z-10 bg-[#ECEFF4] text-slate-900">
            <tr>
              <th className="border border-slate-400 px-2 py-1 min-w-[66px] text-center font-bold bg-[#E2E8F0]">
                교시
              </th>
              {plan.involvedTeacherIds.map((tid) => {
                const t = teacherMap.get(tid);
                const no = teacherNoMap.get(tid) || 0;
                const row = rowByTid.get(tid);
                return (
                  <th
                    key={tid}
                    className={`border border-slate-400 px-2 py-1 min-w-[74px] text-center font-bold whitespace-nowrap ${
                      row?.hasHardBlock
                        ? 'bg-rose-200 text-rose-950'
                        : row?.hasAnyProblem
                        ? 'bg-amber-100 text-amber-950'
                        : 'bg-[#ECEFF4]'
                    }`}
                  >
                    {String(no).padStart(2, '0')}
                    {t?.name}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {daysToShow.map((d, dIdx) => (
              <React.Fragment key={d}>
                {dIdx > 0 && (
                  <tr>
                    <td
                      colSpan={plan.involvedTeacherIds.length + 1}
                      className="h-2 bg-slate-200 border border-slate-300"
                    />
                  </tr>
                )}
                {[0, 1, 2, 3, 4, 5, 6].map((p) => {
                  const isFromRow = d === plan.fromDay && p === plan.fromPeriod;
                  const isToRow = d === plan.toDay && p === plan.toPeriod;
                  const isSwapRow = isFromRow || isToRow;
                  return (
                    <tr key={`${d}-${p}`}>
                      <td
                        className={`border border-slate-400 px-1.5 py-0.5 text-center font-semibold whitespace-nowrap ${
                          isSwapRow ? 'bg-[#00FF00] text-slate-950 font-extrabold' : 'bg-[#F8FAFC] text-slate-700'
                        }`}
                      >
                        {project.meta.days[d]} {p + 1}교시
                      </td>
                      {plan.involvedTeacherIds.map((tid) => {
                        const t = teacherMap.get(tid);
                        const cells = byTeacherSlot.get(`${tid}|${d}|${p}`) || [];
                        const primary = cells[0];
                        const isForb = Boolean(t?.forbiddenSlots.includes(`${d}-${p}`));
                        const rowInfo = rowByTid.get(tid);
                        const isDupPink = Boolean(
                          rowInfo?.duplicateSlotKeysAfter.includes(`${d}-${p}`)
                        );
                        const label = primary
                          ? `${classMap.get(primary.classId)?.name || primary.classId}${subjectMap.get(primary.subjectId)?.shortName || ''}`
                          : '';

                        let bg = 'bg-white';
                        if (isSwapRow) bg = 'bg-[#00FF00] font-bold text-slate-950';
                        else if (isDupPink) bg = 'bg-[#FFC0CB] text-rose-950 font-semibold';
                        else if (primary?.locked) bg = 'bg-[#FFF066] text-slate-900';
                        else if (isForb) bg = 'bg-slate-100 text-rose-600 font-bold';

                        return (
                          <td
                            key={tid}
                            className={`border border-slate-400 px-1.5 py-0.5 text-center whitespace-nowrap ${bg}`}
                          >
                            {isForb && !primary ? 'X' : label}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  // Compute cell color in ① 작업교사 시간표 (matching original Comcigan color legend!)
  const getWorkCellStyle = (d: number, p: number, cell?: ScheduleCell) => {
    const isMovingOrigin = Boolean(movingCell && movingCell.day === d && movingCell.period === p);
    const isMovingTarget = Boolean(
      movingCell && hoverTargetSlot && hoverTargetSlot.day === d && hoverTargetSlot.period === p
    );
    const isForb = Boolean(workTeacher?.forbiddenSlots.includes(`${d}-${p}`));
    const isDup = workTeacherDups.has(`${d}-${p}`);
    const isSelectedCls = Boolean(cell && activeClass && cell.classId === activeClass.id);
    const assign = cell ? assignMap.get(cell.assignmentId) : undefined;
    const hasSpecialAttr = Boolean(
      assign && (assign.simultaneousGroupId || assign.specialRoomId || assign.consecutive > 1)
    );

    // Unassigned placement highlight (형광초록)
    if (selectedUnassigned && workTeacher && selectedUnassigned.teacherId === workTeacher.id) {
      if (canPlaceUnassignedClean(selectedUnassigned, d, p)) {
        return 'bg-[#22FF22] text-slate-950 font-bold ring-1 ring-inset ring-emerald-700 cursor-pointer';
      }
    }

    if (isMovingOrigin && colorFlags.beforeMove) {
      return 'bg-[#9FA8DA] text-slate-950 font-extrabold ring-2 ring-inset ring-blue-700 cursor-pointer';
    }
    if (isMovingTarget && colorFlags.afterMove) {
      return 'bg-[#00FF00] text-slate-950 font-extrabold ring-2 ring-inset ring-blue-700 cursor-pointer';
    }
    if (cell?.locked && colorFlags.attribute) {
      return 'bg-[#FFFF00] text-slate-950 font-semibold cursor-pointer';
    }
    if (isDup && colorFlags.duplicate) {
      return 'bg-[#FFC0CB] text-rose-950 font-semibold cursor-pointer';
    }
    if (isSelectedCls && colorFlags.assignedClass) {
      return 'bg-[#D6ECFF] text-slate-950 font-semibold cursor-pointer';
    }
    if (hasSpecialAttr && colorFlags.attribute) {
      return 'bg-[#FFA07A]/80 text-slate-950 cursor-pointer';
    }
    if (isForb && colorFlags.tempForbidden) {
      return 'bg-[#E2E8F0] text-rose-700 font-bold cursor-pointer';
    }
    return 'bg-white hover:bg-blue-50/70 text-slate-900 cursor-pointer';
  };

  return (
    <div className="flex flex-col gap-2 select-none">
      {/* Status / Guidance Bar */}
      <div className="bg-[#EEF2F7] border border-slate-300 rounded-lg px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span className="px-2 py-0.5 rounded bg-blue-700 text-white font-bold text-[11px] shrink-0">
            배정교시 이동하기
          </span>
          <span className="text-slate-800 font-medium truncate">
            {statusNotice ||
              '① 작업교사 시간표에서 이동할 교시를 클릭한 뒤, 이동할 교시 위에 마우스를 올리면 하단에 ③ 연쇄이동 비교표가 실시간으로 표시됩니다. (우클릭: 삭제/금지/잠금)'}
          </span>
        </div>
        {movingCell && (
          <button
            onClick={() => {
              setMovingCellId(null);
              setHoverTargetSlot(null);
            }}
            className="px-2.5 py-0.5 rounded bg-blue-700 hover:bg-blue-800 text-white font-bold text-[11px] shrink-0"
          >
            이동 선택 해제 (Esc)
          </button>
        )}
      </div>

      {/* ========================================================= */}
      {/* TOP HALF: ① 작업교사 시간표 | ② 미배정 시수 | ③ 교사 시수표 */}
      {/* ========================================================= */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2">
        {/* ① 작업교사 시간표 */}
        <div className="lg:col-span-5 bg-white border border-slate-400 rounded-md overflow-hidden shadow-2xs flex flex-col">
          <div className="bg-[#F1F5F9] border-b border-slate-400 px-2.5 py-1 text-center font-extrabold text-xs text-slate-900">
            {workTeacher
              ? `${workTeacher.name}(${teacherNoMap.get(workTeacher.id) || 0}) 선생님 시간표`
              : '작업교사 시간표'}
          </div>
          <table className="w-full text-[11px] border-collapse table-fixed flex-1">
            <thead>
              <tr className="bg-[#F8FAFC] text-slate-800">
                <th className="border-b border-r border-slate-400 py-1 w-10 font-bold">교시</th>
                {project.meta.days.map((d) => (
                  <th key={d} className="border-b border-r border-slate-400 py-1 font-bold">
                    {d}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[0, 1, 2, 3, 4, 5, 6].map((p) => (
                <tr key={p}>
                  <td className="border-b border-r border-slate-400 py-1.5 text-center font-bold bg-[#F8FAFC] text-slate-700">
                    {p + 1}
                  </td>
                  {project.meta.days.map((_, d) => {
                    const cells = workTeacher
                      ? byTeacherSlot.get(`${workTeacher.id}|${d}|${p}`) || []
                      : [];
                    const primary = cells[0];
                    const isForb = Boolean(workTeacher?.forbiddenSlots.includes(`${d}-${p}`));
                    const label = primary
                      ? `${classMap.get(primary.classId)?.name || primary.classId}${subjectMap.get(primary.subjectId)?.shortName || ''}`
                      : '';

                    return (
                      <td
                        key={d}
                        onClick={() => handleWorkGridClick(d, p, primary)}
                        onMouseEnter={() => {
                          if (movingCell) setHoverTargetSlot({ day: d, period: p });
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          if (!workTeacher) return;
                          setContextMenu({
                            x: Math.min(e.clientX, window.innerWidth - 210),
                            y: Math.min(e.clientY, window.innerHeight - 220),
                            teacherId: workTeacher.id,
                            day: d,
                            period: p,
                            cell: primary,
                          });
                        }}
                        className={`border-b border-r border-slate-400 px-1 py-1.5 text-center truncate h-8 transition-colors ${getWorkCellStyle(
                          d,
                          p,
                          primary
                        )}`}
                      >
                        {primary ? (
                          <span className="inline-flex items-center justify-center gap-0.5 truncate max-w-full">
                            {primary.locked && <Lock className="w-2.5 h-2.5 text-amber-700 shrink-0" />}
                            <span className="truncate">{label}</span>
                          </span>
                        ) : isForb ? (
                          'X'
                        ) : null}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* ② 미배정 시수 */}
        <div className="lg:col-span-4 bg-white border border-slate-400 rounded-md overflow-hidden shadow-2xs flex flex-col max-h-[272px]">
          <div className="bg-[#F1F5F9] border-b border-slate-400 px-2.5 py-1 text-center font-extrabold text-xs text-blue-800">
            미배정 시수 ({unassignedUnits.reduce((s, u) => s + u.remainingHours, 0)}시간)
          </div>
          <div className="flex-1 overflow-auto">
            <table className="w-full text-[11px] border-collapse">
              <thead className="sticky top-0 bg-[#F8FAFC] text-slate-700">
                <tr>
                  <th className="border-b border-r border-slate-300 py-1 px-1.5 w-9">순</th>
                  <th className="border-b border-r border-slate-300 py-1 px-1.5 text-left">성명</th>
                  <th className="border-b border-r border-slate-300 py-1 px-1.5 text-left">과목</th>
                  <th className="border-b border-r border-slate-300 py-1 px-1.5">학급</th>
                  <th className="border-b border-slate-300 py-1 px-1.5">미배정</th>
                </tr>
              </thead>
              <tbody>
                {unassignedUnits.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-emerald-700 font-bold">
                      미배정 시수가 없습니다!
                    </td>
                  </tr>
                ) : (
                  unassignedUnits.map((u, idx) => {
                    const active = selectedUnassigned?.assignmentId === u.assignmentId;
                    const t = teacherMap.get(u.teacherId);
                    const tNo = teacherNoMap.get(u.teacherId) || 0;
                    return (
                      <tr
                        key={u.assignmentId}
                        onClick={() => {
                          const next = active ? null : u;
                          setSelectedUnassigned(next);
                          setMovingCellId(null);
                          setHoverTargetSlot(null);
                          if (next) {
                            setWorkTeacherId(next.teacherId);
                            setSelectedClassId(next.classId);
                            setStatusNotice(
                              `미배정 선택: ${t?.name} · ${classMap.get(next.classId)?.name}${subjectMap.get(next.subjectId)?.shortName} — ① 작업교사 시간표의 초록색 칸을 클릭해 배정하세요.`
                            );
                          }
                        }}
                        className={`cursor-pointer ${
                          active
                            ? 'bg-[#0078D7] text-white font-bold'
                            : 'hover:bg-blue-50 text-slate-800'
                        }`}
                      >
                        <td className="border-b border-r border-slate-200 py-0.5 px-1.5 text-center">
                          {String(idx + 1).padStart(2, '0')}
                        </td>
                        <td className="border-b border-r border-slate-200 py-0.5 px-1.5 truncate">
                          {String(tNo).padStart(2, '0')}_{t?.name}
                        </td>
                        <td className="border-b border-r border-slate-200 py-0.5 px-1.5 truncate">
                          {subjectMap.get(u.subjectId)?.shortName}
                        </td>
                        <td className="border-b border-r border-slate-200 py-0.5 px-1.5 text-center">
                          {classMap.get(u.classId)?.name}
                        </td>
                        <td className="border-b border-slate-200 py-0.5 px-1.5 text-center font-mono">
                          {u.remainingHours}/{u.totalHours}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* ③ 교사 시수표 */}
        <div className="lg:col-span-3 bg-white border border-slate-400 rounded-md overflow-hidden shadow-2xs flex flex-col max-h-[272px]">
          <div className="bg-[#F1F5F9] border-b border-slate-400 px-2.5 py-1 text-center font-extrabold text-xs text-slate-900">
            {workTeacher
              ? `${workTeacher.name}(${teacherNoMap.get(workTeacher.id) || 0}) 시수표`
              : '교사 시수표'}
          </div>
          <div className="flex-1 overflow-auto">
            <table className="w-full text-[11px] border-collapse">
              <thead className="sticky top-0 bg-[#F8FAFC] text-slate-700">
                <tr>
                  <th className="border-b border-r border-slate-300 py-1 px-1.5 text-left">과목</th>
                  <th className="border-b border-r border-slate-300 py-1 px-1 w-9">학년</th>
                  <th className="border-b border-r border-slate-300 py-1 px-1 w-10">반</th>
                  <th className="border-b border-r border-slate-300 py-1 px-1 w-11">미배정</th>
                  <th className="border-b border-slate-300 py-1 px-1 w-9">시수</th>
                </tr>
              </thead>
              <tbody>
                {workTeacherAssignments.map((row) => {
                  const isSelCls = activeClass?.id === row.assignment.classId;
                  return (
                    <tr
                      key={row.assignment.id}
                      onClick={() => setSelectedClassId(row.assignment.classId)}
                      className="cursor-pointer hover:bg-blue-50 text-slate-800"
                    >
                      <td className="border-b border-r border-slate-200 py-0.5 px-1.5 truncate font-medium">
                        {row.subjectShort}
                      </td>
                      <td
                        className={`border-b border-r border-slate-200 py-0.5 px-1 text-center font-bold ${
                          isSelCls ? 'bg-[#00FF00] text-slate-950' : ''
                        }`}
                      >
                        {row.grade}
                      </td>
                      <td className="border-b border-r border-slate-200 py-0.5 px-1 text-center">
                        {row.className}
                      </td>
                      <td
                        className={`border-b border-r border-slate-200 py-0.5 px-1 text-center ${
                          row.unassigned > 0 ? 'text-rose-600 font-bold' : 'text-slate-500'
                        }`}
                      >
                        {row.unassigned}
                      </td>
                      <td className="border-b border-slate-200 py-0.5 px-1 text-center font-semibold">
                        {row.total}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* ========================================================= */}
      {/* MIDDLE CONTROL BAR: 색상 체크박스 범례 + 요일간 이동방법    */}
      {/* ========================================================= */}
      <div className="bg-[#ECEFF4] border border-slate-300 rounded-md px-3 py-1.5 flex flex-wrap items-center justify-between gap-3 text-[11px]">
        {/* Comcigan 6 Color Legend Checkboxes */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <label className="inline-flex items-center gap-1 cursor-pointer">
            <span className="w-4 h-3 bg-[#D6ECFF] border border-slate-400 inline-block" />
            <input
              type="checkbox"
              checked={colorFlags.assignedClass}
              onChange={(e) => setColorFlags({ ...colorFlags, assignedClass: e.target.checked })}
            />
            배정학급
          </label>
          <label className="inline-flex items-center gap-1 cursor-pointer">
            <span className="w-4 h-3 bg-[#9FA8DA] border border-blue-700 inline-block" />
            <input
              type="checkbox"
              checked={colorFlags.beforeMove}
              onChange={(e) => setColorFlags({ ...colorFlags, beforeMove: e.target.checked })}
            />
            이동전교시
          </label>
          <label className="inline-flex items-center gap-1 cursor-pointer">
            <span className="w-4 h-3 bg-[#00FF00] border border-blue-700 inline-block" />
            <input
              type="checkbox"
              checked={colorFlags.afterMove}
              onChange={(e) => setColorFlags({ ...colorFlags, afterMove: e.target.checked })}
            />
            이동후교시
          </label>
          <label className="inline-flex items-center gap-1 cursor-pointer">
            <span className="w-4 h-3 bg-[#FFC0CB] border border-slate-400 inline-block" />
            <input
              type="checkbox"
              checked={colorFlags.duplicate}
              onChange={(e) => setColorFlags({ ...colorFlags, duplicate: e.target.checked })}
            />
            중복교시
          </label>
          <label className="inline-flex items-center gap-1 cursor-pointer">
            <span className="w-4 h-3 bg-[#FFA07A] border border-slate-400 inline-block" />
            <input
              type="checkbox"
              checked={colorFlags.attribute}
              onChange={(e) => setColorFlags({ ...colorFlags, attribute: e.target.checked })}
            />
            속성표시(동시/잠금)
          </label>
          <label className="inline-flex items-center gap-1 cursor-pointer">
            <span className="w-4 h-3 bg-[#E2E8F0] border border-slate-400 text-[9px] text-rose-700 font-bold inline-flex items-center justify-center">
              X
            </span>
            <input
              type="checkbox"
              checked={colorFlags.tempForbidden}
              onChange={(e) => setColorFlags({ ...colorFlags, tempForbidden: e.target.checked })}
            />
            임시금지
          </label>
        </div>

        {/* 요일간 이동할 때 이동방법 (노란 박스) */}
        <div className="flex items-center gap-3 bg-[#FFF8B0] border border-amber-400 px-3 py-1 rounded">
          <span className="font-bold text-slate-800">요일간 이동방법:</span>
          <label className="inline-flex items-center gap-1 cursor-pointer font-semibold">
            <input
              type="radio"
              name="comciganMoveMethod"
              checked={moveMethod === 'chain'}
              onChange={() => setMoveMethod('chain')}
            />
            연쇄이동
          </label>
          <label className="inline-flex items-center gap-1 cursor-pointer font-semibold">
            <input
              type="radio"
              name="comciganMoveMethod"
              checked={moveMethod === 'optimal'}
              onChange={() => setMoveMethod('optimal')}
            />
            최적이동
          </label>
        </div>
      </div>

      {/* ========================================================= */}
      {/* BOTTOM HALF:                                              */}
      {/*  - 이동 모드(① 선택 + ② 호버): ③ 연쇄이동 비교표 | ⑥ 교사목록 */}
      {/*  - 평상시: ④ 학급시간표 | ⑤ 임시교사 시간표 | ⑥ 교사목록     */}
      {/* ========================================================= */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2">
        {movingCell && liveChainPlan ? (
          /* ③번 연쇄이동 비교표 (`02_BIN0002.png` 그대로!) */
          <div className="lg:col-span-9 bg-[#D9DCE1] border border-slate-400 rounded-md p-2 flex flex-col gap-1.5 min-h-[300px] max-h-[380px]">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-300 rounded px-2.5 py-1 text-xs">
              <div className="flex items-center gap-2 font-bold text-slate-900">
                <span className="px-1.5 py-0.5 rounded bg-[#00FF00] text-slate-950 text-[10px] font-extrabold">
                  ③ 연쇄이동 실시간 미리보기
                </span>
                <span>{liveChainPlan.summary}</span>
                <ArrowRight className="w-3.5 h-3.5 text-blue-700" />
                <span className="text-blue-700">클릭 시 이동 실행</span>
              </div>
              <div className="flex items-center gap-2 text-[11px]">
                {!liveChainPlan.hasHardBlock && !liveChainPlan.hasSoftProblems ? (
                  <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                    <CheckCircle2 className="w-3.5 h-3.5" /> 문제점 없음 (즉시 이동)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-rose-700 font-bold">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    {liveChainPlan.hasHardBlock
                      ? '금지/잠금 충돌 (클릭 시 문제점·삭제이동 창)'
                      : '분홍 중복/연강 주의 (클릭 시 문제점 확인 창)'}
                  </span>
                )}
              </div>
            </div>
            <div className="flex-1 overflow-auto">{renderChainComparisonTable(liveChainPlan)}</div>
          </div>
        ) : (
          /* 평상시: ④ 학급시간표 + ⑤ 임시교사 시간표 (`03_BIN0003.png`) */
          <>
            {/* ④ 학급시간표 */}
            <div className="lg:col-span-5 bg-white border border-slate-400 rounded-md overflow-hidden shadow-2xs flex flex-col">
              <div className="bg-[#F1F5F9] border-b border-slate-400 px-2.5 py-1 flex items-center justify-between text-xs">
                <span className="font-extrabold text-slate-900">
                  {activeClass
                    ? `제 ${activeClass.grade} 학년 ${activeClass.shortName} 반 시간표 (${activeClass.name})`
                    : '학급시간표'}
                </span>
                <span className="text-[10px] text-blue-700 font-semibold">
                  마우스 올림 → ⑤ 임시교사 표시
                </span>
              </div>
              <table className="w-full text-[11px] border-collapse table-fixed flex-1">
                <thead>
                  <tr className="bg-[#F8FAFC] text-slate-800">
                    <th className="border-b border-r border-slate-400 py-1 w-10 font-bold">교시</th>
                    {project.meta.days.map((d) => (
                      <th key={d} className="border-b border-r border-slate-400 py-1 font-bold">
                        {d}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[0, 1, 2, 3, 4, 5, 6].map((p) => (
                    <tr key={p}>
                      <td className="border-b border-r border-slate-400 py-1.5 text-center font-bold bg-[#F8FAFC] text-slate-700">
                        {p + 1}
                      </td>
                      {project.meta.days.map((_, d) => {
                        const maxP = activeClass
                          ? getGradeMaxPeriod(project, activeClass.grade, d)
                          : 7;
                        const out = p >= maxP;
                        const cells = activeClass
                          ? byClassSlot.get(`${activeClass.id}|${d}|${p}`) || []
                          : [];
                        const primary = cells[0];
                        const tNo = primary ? teacherNoMap.get(primary.teacherId) || 0 : 0;
                        const isWorkTeacherCell = Boolean(
                          primary && workTeacher && primary.teacherId === workTeacher.id
                        );
                        const isHoverTemp = Boolean(
                          primary && tempTeacherId === primary.teacherId && tempHighlightSlot === `${d}-${p}`
                        );
                        const isUnassignedGreen = Boolean(
                          selectedUnassigned &&
                            activeClass &&
                            selectedUnassigned.classId === activeClass.id &&
                            canPlaceUnassignedClean(selectedUnassigned, d, p)
                        );

                        let bg = 'bg-white hover:bg-blue-50';
                        if (out) bg = 'bg-slate-100 text-slate-300';
                        else if (isUnassignedGreen || isHoverTemp) bg = 'bg-[#00FF00] text-slate-950 font-bold';
                        else if (primary?.locked && colorFlags.attribute) bg = 'bg-[#FFFF00] font-semibold';
                        else if (isWorkTeacherCell && colorFlags.attribute) bg = 'bg-[#FFA07A]/80 font-semibold';

                        return (
                          <td
                            key={d}
                            onMouseEnter={() => {
                              if (!out && primary) {
                                setTempTeacherId(primary.teacherId);
                                setTempHighlightSlot(`${d}-${p}`);
                              }
                            }}
                            onClick={() => {
                              if (out) return;
                              if (
                                selectedUnassigned &&
                                activeClass &&
                                selectedUnassigned.classId === activeClass.id
                              ) {
                                handleWorkGridClick(d, p, primary);
                              } else if (primary) {
                                // Click in ④ 학급시간표 opens that teacher or selects cell
                                selectTeacher(primary.teacherId, activeClass?.id);
                              }
                            }}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              if (!out && primary) {
                                setContextMenu({
                                  x: Math.min(e.clientX, window.innerWidth - 210),
                                  y: Math.min(e.clientY, window.innerHeight - 220),
                                  teacherId: primary.teacherId,
                                  day: d,
                                  period: p,
                                  cell: primary,
                                });
                              }
                            }}
                            className={`border-b border-r border-slate-400 px-1 py-1.5 text-center truncate h-8 cursor-pointer ${bg}`}
                            title={
                              primary
                                ? `${subjectMap.get(primary.subjectId)?.fullName} — ${teacherMap.get(primary.teacherId)?.name}(${tNo})`
                                : ''
                            }
                          >
                            {out
                              ? 'X'
                              : primary
                              ? `${subjectMap.get(primary.subjectId)?.shortName || ''}${String(tNo).padStart(2, '0')}`
                              : ''}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* ⑤ 임시교사 시간표 (④ 학급시간표 마우스 호버 시 실시간 전환!) */}
            <div className="lg:col-span-4 bg-white border border-slate-400 rounded-md overflow-hidden shadow-2xs flex flex-col">
              <div className="bg-[#F1F5F9] border-b border-slate-400 px-2.5 py-1 flex items-center justify-between text-xs">
                <span className="font-extrabold text-slate-900">
                  {tempTeacher
                    ? `${tempTeacher.name}(${teacherNoMap.get(tempTeacher.id) || 0}) 시간표 [임시]`
                    : '임시교사 시간표 (④ 학급표에 마우스 올림)'}
                </span>
                {tempTeacher && (
                  <button
                    onClick={() => selectTeacher(tempTeacher.id, activeClass?.id)}
                    className="text-[10px] px-1.5 py-0.5 rounded bg-blue-600 text-white font-bold hover:bg-blue-700"
                  >
                    작업교사로 열기
                  </button>
                )}
              </div>
              <table className="w-full text-[11px] border-collapse table-fixed flex-1">
                <thead>
                  <tr className="bg-[#F8FAFC] text-slate-800">
                    <th className="border-b border-r border-slate-400 py-1 w-9 font-bold">교시</th>
                    {project.meta.days.map((d) => (
                      <th key={d} className="border-b border-r border-slate-400 py-1 font-bold">
                        {d}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[0, 1, 2, 3, 4, 5, 6].map((p) => (
                    <tr key={p}>
                      <td className="border-b border-r border-slate-400 py-1.5 text-center font-bold bg-[#F8FAFC] text-slate-700">
                        {p + 1}
                      </td>
                      {project.meta.days.map((_, d) => {
                        const cells = tempTeacher
                          ? byTeacherSlot.get(`${tempTeacher.id}|${d}|${p}`) || []
                          : [];
                        const primary = cells[0];
                        const isForb = Boolean(tempTeacher?.forbiddenSlots.includes(`${d}-${p}`));
                        const isHighlighted = tempHighlightSlot === `${d}-${p}`;
                        const isSameCls = Boolean(primary && activeClass && primary.classId === activeClass.id);

                        let bg = 'bg-white';
                        if (isHighlighted && primary) bg = 'bg-[#00FF00] text-slate-950 font-extrabold';
                        else if (isSameCls) bg = 'bg-[#D6ECFF] font-semibold';
                        else if (isForb) bg = 'bg-[#E2E8F0] text-rose-700 font-bold';

                        return (
                          <td
                            key={d}
                            className={`border-b border-r border-slate-400 px-0.5 py-1.5 text-center truncate h-8 ${bg}`}
                          >
                            {primary
                              ? `${classMap.get(primary.classId)?.name || primary.classId}${subjectMap.get(primary.subjectId)?.shortName || ''}`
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
          </>
        )}

        {/* ⑥ 우하단 교사목록 */}
        <div className="lg:col-span-3 bg-white border border-slate-400 rounded-md overflow-hidden shadow-2xs flex flex-col max-h-[300px]">
          <div className="bg-[#F1F5F9] border-b border-slate-400 px-2 py-1 flex items-center justify-between text-xs">
            <span className="font-extrabold text-slate-900">교사목록 ({teacherDirectory.length})</span>
            <label className="inline-flex items-center gap-1 text-[10px] text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={hideVirtual}
                onChange={(e) => setHideVirtual(e.target.checked)}
              />
              가상숨김
            </label>
          </div>
          <div className="flex-1 overflow-auto">
            <table className="w-full text-[11px] border-collapse">
              <thead className="sticky top-0 bg-[#F8FAFC] text-slate-700">
                <tr>
                  <th className="border-b border-r border-slate-300 py-1 px-1 w-8">순</th>
                  <th className="border-b border-r border-slate-300 py-1 px-1.5 text-left">성명</th>
                  <th className="border-b border-r border-slate-300 py-1 px-1 w-9">미배</th>
                  <th className="border-b border-slate-300 py-1 px-1.5 text-left">과목</th>
                </tr>
              </thead>
              <tbody>
                {teacherDirectory.map((item) => {
                  const isSel = workTeacher?.id === item.teacher.id;
                  return (
                    <tr
                      key={item.teacher.id}
                      onClick={() => selectTeacher(item.teacher.id)}
                      className={`cursor-pointer ${
                        isSel
                          ? 'bg-[#0078D7] text-white font-bold'
                          : 'hover:bg-blue-50 text-slate-800'
                      }`}
                    >
                      <td className="border-b border-r border-slate-200 py-0.5 px-1 text-center">
                        {String(item.no).padStart(2, '0')}
                      </td>
                      <td className="border-b border-r border-slate-200 py-0.5 px-1.5 whitespace-nowrap">
                        {item.teacher.name}
                        <span className={`ml-0.5 text-[10px] ${isSel ? 'text-blue-100' : 'text-slate-400'}`}>
                          {item.totalHours}
                        </span>
                      </td>
                      <td
                        className={`border-b border-r border-slate-200 py-0.5 px-1 text-center font-bold ${
                          item.unassigned > 0
                            ? isSel
                              ? 'text-yellow-200'
                              : 'text-rose-600'
                            : ''
                        }`}
                      >
                        {item.unassigned > 0 ? item.unassigned : ''}
                      </td>
                      <td className="border-b border-slate-200 py-0.5 px-1.5 truncate max-w-[90px]">
                        {item.subjects}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* ========================================================= */}
      {/* `연쇄 이동시 문제점` 팝업 모달 (`01_BIN0001.png` 원형 재현) */}
      {/* ========================================================= */}
      {problemModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-[#F0F0F0] border-2 border-slate-600 rounded-lg shadow-2xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden text-xs">
            {/* Title Bar */}
            <div className="bg-slate-800 text-white px-3.5 py-2 flex items-center justify-between">
              <span className="font-bold">이동시 문제점 — 연쇄 이동시 문제점</span>
              <button onClick={() => setProblemModal(null)} className="hover:bg-slate-700 p-1 rounded">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 flex-1 overflow-auto space-y-3">
              <h3 className="text-center text-base font-extrabold text-blue-800">
                연쇄 이동시 문제점
              </h3>

              {/* Top Issue Table */}
              <div className="bg-white border border-slate-400 overflow-auto max-h-44">
                <table className="w-full text-[11px] border-collapse">
                  <thead className="bg-[#E2E8F0] text-slate-900 sticky top-0">
                    <tr>
                      <th className="border border-slate-400 py-1 px-1.5">순</th>
                      <th className="border border-slate-400 py-1 px-2">교사</th>
                      <th className="border border-slate-400 py-1 px-2">
                        {project.meta.days[problemModal.plan.fromDay]}
                        {problemModal.plan.fromPeriod + 1}
                      </th>
                      <th className="border border-slate-400 py-1 px-2">
                        {project.meta.days[problemModal.plan.toDay]}
                        {problemModal.plan.toPeriod + 1}
                      </th>
                      <th className="border border-slate-400 py-1 px-1.5">중복</th>
                      <th className="border border-slate-400 py-1 px-1.5">학년</th>
                      <th className="border border-slate-400 py-1 px-1.5">주5일</th>
                      <th className="border border-slate-400 py-1 px-1.5">연속</th>
                      <th className="border border-slate-400 py-1 px-1.5">점심</th>
                      <th className="border border-slate-400 py-1 px-1.5">특별</th>
                      <th className="border border-slate-400 py-1 px-2">금지</th>
                    </tr>
                  </thead>
                  <tbody>
                    {problemModal.plan.teacherRows.map((row, idx) => (
                      <tr key={row.teacherId} className="text-center hover:bg-slate-50">
                        <td className="border border-slate-300 py-1 px-1.5">
                          {String(idx + 1).padStart(2, '0')}
                        </td>
                        <td className="border border-slate-300 py-1 px-2 font-bold">
                          {row.teacherName}({row.teacherNo})
                        </td>
                        <td className="border border-slate-300 py-1 px-2">{row.fromSlotLabel}</td>
                        <td className="border border-slate-300 py-1 px-2">{row.toSlotLabel}</td>
                        <td className="border border-slate-300 py-1 px-1.5 font-bold text-rose-600">
                          {row.duplicateDay ? 'X' : ''}
                        </td>
                        <td className="border border-slate-300 py-1 px-1.5 font-bold text-rose-600">
                          {row.gradeExceeded ? '초과' : ''}
                        </td>
                        <td className="border border-slate-300 py-1 px-1.5 font-bold text-amber-700">
                          {row.over5Hours ? '초과' : ''}
                        </td>
                        <td className="border border-slate-300 py-1 px-1.5">
                          {row.consecutiveCount >= 3 ? `${row.consecutiveCount}(1회)` : ''}
                        </td>
                        <td className="border border-slate-300 py-1 px-1.5">
                          {row.lunchBridgeCount > 0 ? `${row.lunchBridgeCount}회` : ''}
                        </td>
                        <td className="border border-slate-300 py-1 px-1.5 font-bold text-rose-600">
                          {row.specialRoomConflict ? '중복' : ''}
                        </td>
                        <td className="border border-slate-300 py-1 px-2 font-bold text-rose-700">
                          {row.forbiddenOrLocked}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Middle Chain Comparison Grid */}
              <div className="bg-[#C9CCD1] p-2 border border-slate-400 max-h-64 overflow-auto">
                {renderChainComparisonTable(problemModal.plan)}
              </div>

              {/* Bottom Radio Selection + Buttons */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-stretch">
                <div className="md:col-span-4 bg-white border border-slate-400 p-2.5 text-[11px] text-slate-700 leading-relaxed">
                  이동시 위 항목과 같은 문제점이 있습니다.
                  <br />
                  이동을 원하시면 이동방법을 선택한 후 <strong>[이동 실행]</strong>을 클릭하세요.
                </div>
                <div className="md:col-span-6 bg-white border border-slate-400 p-2.5 space-y-1.5">
                  <div className="font-bold text-slate-800 text-[11px]">이동방법 선택</div>
                  <label
                    className={`flex items-center gap-2 cursor-pointer ${
                      !problemModal.plan.canChainExecute ? 'opacity-50' : ''
                    }`}
                  >
                    <input
                      type="radio"
                      name="problemMoveOption"
                      disabled={!problemModal.plan.canChainExecute}
                      checked={problemModal.option === 'chain'}
                      onChange={() => setProblemModal({ ...problemModal, option: 'chain' })}
                    />
                    <span className="font-semibold">이동시 관련된 교사를 연쇄 이동한다.</span>
                  </label>
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="problemMoveOption"
                      checked={problemModal.option === 'delete-target'}
                      onChange={() => setProblemModal({ ...problemModal, option: 'delete-target' })}
                      className="mt-0.5"
                    />
                    <div>
                      <div className="font-semibold">이동시 이동할 대상교시를 삭제하고 이동한다.</div>
                      <div className="text-[10px] text-slate-500">
                        설명) 관련교사를 연쇄이동 안하고 대상교시에 배정된 학급교사를 미배정으로 삭제하고 이동합니다.
                      </div>
                    </div>
                  </label>
                </div>
                <div className="md:col-span-2 flex flex-col justify-center gap-2">
                  <button
                    onClick={() => {
                      if (problemModal.option === 'chain' && problemModal.plan.canChainExecute) {
                        const next = executeKempeChainPlan(project, problemModal.plan);
                        onChange(next, true);
                        setStatusNotice(`연쇄이동 실행 완료: ${problemModal.plan.summary}`);
                      } else {
                        const next = executeDeleteTargetAndMove(
                          project,
                          problemModal.cell,
                          problemModal.plan.toDay,
                          problemModal.plan.toPeriod,
                          problemModal.plan.blockingAtB
                        );
                        onChange(next, true);
                        setStatusNotice(
                          `대상교시 ${problemModal.plan.blockingAtB.length}건 삭제(미배정 이동) 후 이동 완료!`
                        );
                      }
                      setProblemModal(null);
                      setMovingCellId(null);
                      setHoverTargetSlot(null);
                    }}
                    className="py-2.5 bg-blue-700 hover:bg-blue-800 text-white font-bold rounded border border-blue-900 shadow-xs"
                  >
                    이동 실행
                  </button>
                  <button
                    onClick={() => setProblemModal(null)}
                    className="py-2 bg-white hover:bg-slate-100 text-slate-800 font-bold rounded border border-slate-400"
                  >
                    취소
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 수동배정 시 `무조건 삭제하고 배정할까요?` 확인창 */}
      {forcePlacePrompt && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border-2 border-slate-500 rounded-xl shadow-2xl max-w-md w-full p-5 space-y-4">
            <div className="font-extrabold text-sm text-slate-900">
              무조건 삭제하고 배정할까요?
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">
              <strong>
                {project.meta.days[forcePlacePrompt.day]}요일 {forcePlacePrompt.period + 1}교시
              </strong>
              에 이미 <strong>{forcePlacePrompt.existingDesc}</strong> 수업이 배정되어 있습니다.
              <br />
              [예]를 클릭하면 기존 수업을 <strong>미배정 시수</strong>로 옮기고 현재 수업을 배정합니다.
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => {
                  const next = forcePlaceUnassignedUnit(
                    project,
                    forcePlacePrompt.unit,
                    forcePlacePrompt.day,
                    forcePlacePrompt.period
                  );
                  onChange(next, true);
                  setStatusNotice('기존 수업을 미배정으로 이동하고 강제 배정했습니다.');
                  setForcePlacePrompt(null);
                  setSelectedUnassigned(null);
                }}
                className="px-4 py-1.5 bg-blue-700 hover:bg-blue-800 text-white font-bold text-xs rounded-lg"
              >
                예 (삭제 후 배정)
              </button>
              <button
                onClick={() => setForcePlacePrompt(null)}
                className="px-4 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs rounded-lg"
              >
                아니요
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Right-click context menu (`오른쪽마우스 메뉴`) */}
      {contextMenu && (
        <div
          style={{ left: contextMenu.x, top: contextMenu.y }}
          className="fixed z-50 w-52 bg-white rounded-lg shadow-2xl border border-slate-300 py-1 text-xs text-slate-800"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-3 py-1.5 border-b border-slate-200 text-[11px] font-bold text-slate-500 bg-slate-50">
            {teacherMap.get(contextMenu.teacherId)?.name} · {project.meta.days[contextMenu.day]}
            {contextMenu.period + 1}교시
          </div>
          {contextMenu.cell && (
            <>
              <button
                onClick={() => {
                  onChange(removeCellBundle(project, contextMenu.cell!), true);
                  if (movingCellId === contextMenu.cell!.id) setMovingCellId(null);
                  setStatusNotice('배정삭제 완료 (미배정 시수로 이동)');
                  setContextMenu(null);
                }}
                className="w-full px-3 py-2 text-left hover:bg-rose-50 text-rose-700 flex items-center gap-2 font-semibold"
              >
                <Trash2 className="w-3.5 h-3.5" /> 배정삭제 (Del)
              </button>
              <button
                onClick={() => {
                  onChange(toggleCellBundleLock(project, contextMenu.cell!), true);
                  setStatusNotice(
                    contextMenu.cell!.locked ? '이동금지 해제' : '이동금지(노랑 🔒) 설정'
                  );
                  setContextMenu(null);
                }}
                className="w-full px-3 py-2 text-left hover:bg-amber-50 flex items-center gap-2 font-semibold"
              >
                {contextMenu.cell.locked ? (
                  <Unlock className="w-3.5 h-3.5 text-amber-600" />
                ) : (
                  <Lock className="w-3.5 h-3.5 text-amber-600" />
                )}
                {contextMenu.cell.locked ? '이동금지 해제' : '이동금지 설정 (노랑 🔒)'}
              </button>
            </>
          )}
          <button
            onClick={() => {
              onChange(
                toggleTeacherForbiddenSlot(
                  project,
                  contextMenu.teacherId,
                  contextMenu.day,
                  contextMenu.period
                ),
                true
              );
              setStatusNotice('배정금지(X) 상태를 전환했습니다.');
              setContextMenu(null);
            }}
            className="w-full px-3 py-2 text-left hover:bg-slate-100 flex items-center gap-2 font-semibold"
          >
            <Ban className="w-3.5 h-3.5 text-rose-600" />
            {teacherMap
              .get(contextMenu.teacherId)
              ?.forbiddenSlots.includes(`${contextMenu.day}-${contextMenu.period}`)
              ? '배정금지(X) 해제'
              : '배정금지(X) 지정'}
          </button>
        </div>
      )}
    </div>
  );
};
