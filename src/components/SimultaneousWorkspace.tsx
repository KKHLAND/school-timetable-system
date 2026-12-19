import React, { useState, useMemo, useEffect } from 'react';
import {
  Sparkles,
  RotateCcw,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Activity,
  X,
  Lock,
  Unlock,
  Ban,
} from 'lucide-react';
import type {
  TimetableProject,
  SimultaneousGroup,
  ScheduleCell,
  TeachingAssignment,
} from '../types/timetable';
import { getGradeMaxPeriod } from '../engine/diagnostics';
import { runComciganAutoSolver, DEFAULT_SOLVER_OPTIONS } from '../engine/solver';
import { toggleCellBundleLock, toggleTeacherForbiddenSlot } from '../engine/moveEngine';

interface Props {
  project: TimetableProject;
  onChange: (next: TimetableProject, pushHistory?: boolean) => void;
}

interface CtxMenu {
  x: number;
  y: number;
  day: number;
  period: number;
  teacherId: string;
  cell?: ScheduleCell;
}

/**
 * Authentic Comcigan `동시수업 배정` & `동시수업 등록부` (`동시수업.hwp`)
 */
export const SimultaneousWorkspace: React.FC<Props> = ({ project, onChange }) => {
  const [selectedGroupId, setSelectedGroupId] = useState<string>(
    project.simultaneousGroups[0]?.id || ''
  );
  const [movingFromSlot, setMovingFromSlot] = useState<{ day: number; period: number } | null>(
    null
  );
  const [ignoreLocked, setIgnoreLocked] = useState(false);
  const [running, setRunning] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [ctxMenu, setCtxMenu] = useState<CtxMenu | null>(null);

  // `동시수업 등록하기` Modal state
  const [registerOpen, setRegisterOpen] = useState(false);
  const [regGrade, setRegGrade] = useState<number>(2);
  const [regName, setRegName] = useState('');
  const [regConsecutive, setRegConsecutive] = useState<1 | 2 | 3>(1);
  const [regSelectedAssignIds, setRegSelectedAssignIds] = useState<string[]>([]);

  // `모의실행` Modal state
  const [simModalOpen, setSimModalOpen] = useState(false);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [ctxMenu]);

  const teacherMap = useMemo(() => new Map(project.teachers.map((t) => [t.id, t])), [project.teachers]);
  const teacherNoMap = useMemo(
    () => new Map(project.teachers.map((t, i) => [t.id, i + 1])),
    [project.teachers]
  );
  const classMap = useMemo(() => new Map(project.classes.map((c) => [c.id, c])), [project.classes]);
  const subjectMap = useMemo(() => new Map(project.subjects.map((s) => [s.id, s])), [project.subjects]);
  const assignMap = useMemo(() => new Map(project.assignments.map((a) => [a.id, a])), [project.assignments]);

  const selectedGroup =
    project.simultaneousGroups.find((g) => g.id === selectedGroupId) ||
    project.simultaneousGroups[0] ||
    null;

  // Teachers belonging to the currently selected simultaneous group (for top grid columns!)
  const groupTeachers = useMemo(() => {
    if (!selectedGroup) return [];
    const seen = new Set<string>();
    const list: { id: string; name: string; no: number }[] = [];
    for (const aid of selectedGroup.assignmentIds) {
      const a = assignMap.get(aid);
      if (!a) continue;
      const t = teacherMap.get(a.teacherId);
      if (!t || t.isVirtual || seen.has(t.id)) continue;
      seen.add(t.id);
      list.push({ id: t.id, name: t.name, no: teacherNoMap.get(t.id) || 0 });
    }
    return list;
  }, [selectedGroup, assignMap, teacherMap, teacherNoMap]);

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

  const selectedGroupAssignSet = useMemo(
    () => new Set(selectedGroup?.assignmentIds || []),
    [selectedGroup]
  );

  // All simultaneous assignment IDs across ALL groups
  const allSimAssignSet = useMemo(
    () => new Set(project.simultaneousGroups.flatMap((g) => g.assignmentIds)),
    [project.simultaneousGroups]
  );

  // Count how many distinct (day,period) slots each simultaneous group currently occupies
  const groupPlacedSlotsMap = useMemo(() => {
    const res = new Map<string, string[]>();
    project.simultaneousGroups.forEach((grp) => {
      const mSet = new Set(grp.assignmentIds);
      const slots = new Set<string>();
      project.schedule.forEach((c) => {
        if (mSet.has(c.assignmentId)) slots.add(`${c.day}-${c.period}`);
      });
      res.set(grp.id, Array.from(slots).sort());
    });
    return res;
  }, [project.simultaneousGroups, project.schedule]);

  // Priority Move for Simultaneous Group (exact Comcigan rule: auto-unassign non-locked ordinary conflicting lessons!)
  const moveSelectedGroupSlot = (fromD: number, fromP: number, toD: number, toP: number) => {
    if (!selectedGroup) return;
    if (fromD === toD && fromP === toP) {
      setMovingFromSlot(null);
      return;
    }

    const movingCells = project.schedule.filter(
      (c) => c.day === fromD && c.period === fromP && selectedGroupAssignSet.has(c.assignmentId)
    );
    if (movingCells.length === 0) {
      setMovingFromSlot(null);
      return;
    }

    // Check hard blocks: grade max period, teacher forbidden slot, locked or OTHER simultaneous group at target
    const movingTeachers = new Set(movingCells.map((c) => c.teacherId));
    const movingClasses = new Set(movingCells.map((c) => c.classId));

    for (const mc of movingCells) {
      const cls = classMap.get(mc.classId);
      if (toP >= getGradeMaxPeriod(project, cls?.grade || 1, toD)) {
        setStatusMsg(`이동 불가: ${cls?.grade || 1}학년 ${project.meta.days[toD]}요일 최대 교시 초과`);
        return;
      }
      const t = teacherMap.get(mc.teacherId);
      if (t && t.forbiddenSlots.includes(`${toD}-${toP}`)) {
        setStatusMsg(`이동 불가: ${t.name} 교사 ${project.meta.days[toD]}${toP + 1}교시 배정금지(X)`);
        return;
      }
    }

    const conflictingAtTarget = project.schedule.filter((c) => {
      if (c.day !== toD || c.period !== toP) return false;
      if (selectedGroupAssignSet.has(c.assignmentId)) return false;
      const t = teacherMap.get(c.teacherId);
      return (!t?.isVirtual && movingTeachers.has(c.teacherId)) || movingClasses.has(c.classId);
    });

    const lockedOrOtherSim = conflictingAtTarget.filter(
      (c) => (!ignoreLocked && c.locked) || allSimAssignSet.has(c.assignmentId)
    );
    if (lockedOrOtherSim.length > 0) {
      const first = lockedOrOtherSim[0];
      setStatusMsg(
        `이동 불가: 대상 교시에 이동금지 또는 다른 동시수업(${classMap.get(first.classId)?.name} ${subjectMap.get(first.subjectId)?.shortName}) 존재`
      );
      return;
    }

    // Remove ordinary conflicting lessons (move them to unassigned) and move the entire simultaneous group!
    const removeIds = new Set(conflictingAtTarget.map((c) => c.id));
    const movingIds = new Set(movingCells.map((c) => c.id));
    const nextSchedule = project.schedule
      .filter((c) => !removeIds.has(c.id))
      .map((c) => (movingIds.has(c.id) ? { ...c, day: toD, period: toP } : c));

    onChange(
      {
        ...project,
        schedule: nextSchedule,
        updatedAt: new Date().toISOString(),
        version: project.version + 1,
      },
      true
    );
    setMovingFromSlot(null);
    setStatusMsg(
      `동시수업 우선 이동 완료: ${selectedGroup.name} (${project.meta.days[fromD]}${fromP + 1} → ${project.meta.days[toD]}${toP + 1})${
        removeIds.size > 0 ? ` · 일반수업 ${removeIds.size}건 미배정으로 이동` : ''
      }`
    );
  };

  // Auto-assign ALL simultaneous groups (`동시수업 자동배정(전체)`)
  const handleAutoAssignAllSim = async () => {
    setRunning(true);
    setStatusMsg('동시수업 전체 자동배정 중...');
    const simAssigns = project.assignments.filter((a) => allSimAssignSet.has(a.id));
    const baseSchedule = project.schedule.filter(
      (c) => !allSimAssignSet.has(c.assignmentId) || (!ignoreLocked && c.locked)
    );
    const tempProj: TimetableProject = {
      ...project,
      assignments: simAssigns,
      schedule: baseSchedule,
    };
    const res = await runComciganAutoSolver(tempProj, {
      ...DEFAULT_SOLVER_OPTIONS,
      keepLocked: !ignoreLocked,
      keepExisting: true,
      optimizePasses: 0,
    });
    onChange(
      {
        ...project,
        schedule: res.project.schedule,
        updatedAt: new Date().toISOString(),
        version: project.version + 1,
      },
      true
    );
    setRunning(false);
    setStatusMsg(`동시수업 자동배정 완료! (${res.assigned}시수 반영)`);
  };

  // Auto-assign ONLY the selected group (`동시수업 자동배정(선택)`)
  const handleAutoAssignSelectedGroup = async () => {
    if (!selectedGroup) return;
    setRunning(true);
    const grpSet = new Set(selectedGroup.assignmentIds);
    const grpAssigns = project.assignments.filter((a) => grpSet.has(a.id));
    const baseSchedule = project.schedule.filter((c) => !grpSet.has(c.assignmentId));
    const tempProj: TimetableProject = {
      ...project,
      simultaneousGroups: [selectedGroup],
      assignments: grpAssigns,
      schedule: baseSchedule,
    };
    const res = await runComciganAutoSolver(tempProj, {
      ...DEFAULT_SOLVER_OPTIONS,
      keepLocked: !ignoreLocked,
      keepExisting: true,
      optimizePasses: 0,
    });
    onChange(
      {
        ...project,
        schedule: res.project.schedule,
        updatedAt: new Date().toISOString(),
        version: project.version + 1,
      },
      true
    );
    setRunning(false);
    setStatusMsg(`선택 동시수업 '${selectedGroup.name}' 자동배정 완료!`);
  };

  // Reset simultaneous assignments (`배정초기화`)
  const handleClearSimSchedule = () => {
    if (!confirm('동시수업으로 배정된 교시들을 모두 초기화하시겠습니까?')) return;
    const nextSchedule = project.schedule.filter(
      (c) => !allSimAssignSet.has(c.assignmentId) || (!ignoreLocked && c.locked)
    );
    onChange(
      {
        ...project,
        schedule: nextSchedule,
        updatedAt: new Date().toISOString(),
        version: project.version + 1,
      },
      true
    );
    setStatusMsg('동시수업 배정을 초기화했습니다.');
  };

  // Reorder group up/down (`위로 F1`, `아래로 F2`)
  const moveGroupOrder = (gid: string, delta: -1 | 1) => {
    const idx = project.simultaneousGroups.findIndex((g) => g.id === gid);
    const target = idx + delta;
    if (idx === -1 || target < 0 || target >= project.simultaneousGroups.length) return;
    const next = [...project.simultaneousGroups];
    [next[idx], next[target]] = [next[target], next[idx]];
    onChange({ ...project, simultaneousGroups: next }, true);
  };

  const deleteGroup = (gid: string) => {
    if (!confirm('이 동시수업 그룹을 등록부에서 삭제하시겠습니까?')) return;
    onChange(
      {
        ...project,
        simultaneousGroups: project.simultaneousGroups.filter((g) => g.id !== gid),
        assignments: project.assignments.map((a) =>
          a.simultaneousGroupId === gid ? { ...a, simultaneousGroupId: '' } : a
        ),
      },
      true
    );
  };

  // Register new simultaneous group (`동시수업 등록하기`)
  const handleCreateSimGroup = () => {
    if (regSelectedAssignIds.length < 2) {
      alert('동시수업은 2개 이상의 학급/교사 수업을 선택해야 합니다.');
      return;
    }
    const picked = regSelectedAssignIds
      .map((id) => assignMap.get(id))
      .filter((x): x is TeachingAssignment => Boolean(x));
    const minHours = Math.min(...picked.map((a) => a.hours));
    const gid = `SIM_USER_${Date.now().toString(36)}`;
    const newGrp: SimultaneousGroup = {
      id: gid,
      name:
        regName.trim() ||
        `${regGrade}학년 동시수업 ${String.fromCharCode(65 + (project.simultaneousGroups.length % 26))}`,
      grade: regGrade,
      hours: minHours,
      consecutive: regConsecutive,
      assignmentIds: regSelectedAssignIds,
    };
    const idSet = new Set(regSelectedAssignIds);
    onChange(
      {
        ...project,
        simultaneousGroups: [...project.simultaneousGroups, newGrp],
        assignments: project.assignments.map((a) =>
          idSet.has(a.id) ? { ...a, simultaneousGroupId: gid } : a
        ),
      },
      true
    );
    setSelectedGroupId(gid);
    setRegisterOpen(false);
    setRegSelectedAssignIds([]);
    setRegName('');
    setStatusMsg(`새 동시수업 '${newGrp.name}' (${minHours}시수, ${picked.length}학급) 등록 완료!`);
  };

  // Matrix data for `동시수업 등록하기` modal (Subject x Class for regGrade)
  const regGradeClasses = useMemo(
    () => project.classes.filter((c) => c.grade === regGrade),
    [project.classes, regGrade]
  );
  const regMatrixRows = useMemo(() => {
    const clsIds = new Set(regGradeClasses.map((c) => c.id));
    const bySubj = new Map<string, Map<string, TeachingAssignment[]>>();
    project.assignments.forEach((a) => {
      if (!clsIds.has(a.classId)) return;
      if (!bySubj.has(a.subjectId)) bySubj.set(a.subjectId, new Map());
      const clsMap = bySubj.get(a.subjectId)!;
      const arr = clsMap.get(a.classId) || [];
      arr.push(a);
      clsMap.set(a.classId, arr);
    });
    return Array.from(bySubj.entries()).map(([sid, clsMap]) => ({
      subjectId: sid,
      subject: subjectMap.get(sid),
      byClass: clsMap,
    }));
  }, [project.assignments, regGradeClasses, subjectMap]);

  // Simulation diagnostics (`모의실행`)
  const simDiagnostics = useMemo(() => {
    return project.simultaneousGroups.map((grp) => {
      const members = grp.assignmentIds
        .map((id) => assignMap.get(id))
        .filter((x): x is TeachingAssignment => Boolean(x));
      const tIds = Array.from(new Set(members.map((m) => m.teacherId))).filter(
        (id) => !teacherMap.get(id)?.isVirtual
      );
      let feasibleSlots = 0;
      for (let d = 0; d < 5; d++) {
        for (let p = 0; p < 7; p++) {
          const ok = members.every((m) => {
            const cls = classMap.get(m.classId);
            if (p >= getGradeMaxPeriod(project, cls?.grade || 1, d)) return false;
            const t = teacherMap.get(m.teacherId);
            if (t?.forbiddenSlots.includes(`${d}-${p}`)) return false;
            return true;
          });
          if (ok) feasibleSlots++;
        }
      }
      // Count overlap with other groups
      let overlapGroups = 0;
      project.simultaneousGroups.forEach((other) => {
        if (other.id === grp.id) return;
        const otherT = new Set(
          other.assignmentIds
            .map((id) => assignMap.get(id)?.teacherId)
            .filter((tid) => tid && !teacherMap.get(tid)?.isVirtual)
        );
        if (tIds.some((tid) => otherT.has(tid))) overlapGroups++;
      });
      return {
        group: grp,
        teacherCount: tIds.length,
        feasibleSlots,
        overlapGroups,
        placedCount: (groupPlacedSlotsMap.get(grp.id) || []).length,
        risk: feasibleSlots < grp.hours + 3 || overlapGroups >= 6 ? '주의' : '양호',
      };
    });
  }, [project, assignMap, teacherMap, classMap, groupPlacedSlotsMap]);

  return (
    <div className="flex flex-col gap-2.5 select-none">
      {/* Status Banner */}
      <div className="bg-[#EEF2F7] border border-slate-300 rounded-lg px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="px-2 py-0.5 rounded bg-rose-600 text-white font-bold text-[11px]">
            동시수업 시간표 · 등록부
          </span>
          <span className="font-semibold text-slate-800">
            {statusMsg ||
              (selectedGroup
                ? `선택 그룹: ${selectedGroup.name} (교사 ${groupTeachers.length}명) — 빨간 교시 클릭 후 목표 교시 클릭 시 일반수업 삭제 후 우선 이동합니다.`
                : '하단 [동시수업 등록하기]로 동시수업 그룹을 추가하세요.')}
          </span>
        </div>
        {movingFromSlot && (
          <button
            onClick={() => setMovingFromSlot(null)}
            className="px-2.5 py-0.5 rounded bg-rose-600 text-white font-bold text-[11px]"
          >
            이동 취소 (선택: {project.meta.days[movingFromSlot.day]}
            {movingFromSlot.period + 1}교시)
          </button>
        )}
      </div>

      {/* TOP HALF: 원 컴시간 `동시수업 시간표` (`동시수업/01_BIN0001.bmp.png`) */}
      <div className="bg-white border border-slate-400 rounded-md overflow-hidden shadow-2xs">
        <div className="bg-[#F1F5F9] border-b border-slate-400 px-3 py-1.5 flex items-center justify-between">
          <span className="font-extrabold text-sm text-blue-900">
            동시수업 시간표 {selectedGroup ? `— ${selectedGroup.name}` : ''}
          </span>
          <div className="flex items-center gap-3 text-[11px]">
            <span className="inline-flex items-center gap-1">
              <span className="w-3.5 h-3 bg-[#FF0000] inline-block border border-slate-400" /> 현재 그룹
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-3.5 h-3 bg-[#FFA07A] inline-block border border-slate-400" /> 타 동시수업
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-3.5 h-3 bg-[#FFFF00] inline-block border border-slate-400" /> 이동금지
            </span>
            <span className="inline-flex items-center gap-1 font-bold text-rose-700">X 배정금지</span>
          </div>
        </div>

        <div className="overflow-x-auto">
          {groupTeachers.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              하단 동시수업 등록부에서 그룹을 선택하세요.
            </div>
          ) : (
            <table className="w-full text-[11px] border-collapse">
              <thead>
                <tr className="bg-[#E2E8F0] text-slate-900">
                  <th className="sticky left-0 z-20 bg-[#CBD5E1] border border-slate-400 py-1 px-2 w-10">
                    교시
                  </th>
                  {project.meta.days.map((dName, dIdx) => (
                    <th
                      key={dName}
                      colSpan={groupTeachers.length}
                      className={`border border-slate-400 py-1 font-extrabold ${
                        dIdx % 2 === 1 ? 'bg-[#A5F3FC]' : 'bg-[#E2E8F0]'
                      }`}
                    >
                      {dName}요일
                    </th>
                  ))}
                </tr>
                <tr className="bg-[#F8FAFC] text-slate-800">
                  <th className="sticky left-0 z-20 bg-[#E2E8F0] border border-slate-400 py-1 px-1">
                    교사
                  </th>
                  {project.meta.days.map((_, dIdx) =>
                    groupTeachers.map((gt) => (
                      <th
                        key={`${dIdx}-${gt.id}`}
                        className={`border border-slate-400 py-1 px-1 min-w-[66px] whitespace-nowrap font-bold ${
                          dIdx % 2 === 1 ? 'bg-[#ECFEFF]' : 'bg-[#F8FAFC]'
                        }`}
                      >
                        {gt.name}
                        {String(gt.no).padStart(2, '0')}
                      </th>
                    ))
                  )}
                </tr>
              </thead>
              <tbody>
                {[0, 1, 2, 3, 4, 5, 6].map((p) => (
                  <tr key={p}>
                    <td className="sticky left-0 z-10 bg-[#F1F5F9] border border-slate-400 py-1.5 text-center font-bold">
                      {p + 1}
                    </td>
                    {project.meta.days.map((_, dIdx) =>
                      groupTeachers.map((gt) => {
                        const cells = byTeacherSlot.get(`${gt.id}|${dIdx}|${p}`) || [];
                        const primary = cells[0];
                        const t = teacherMap.get(gt.id);
                        const isForb = Boolean(t?.forbiddenSlots.includes(`${dIdx}-${p}`));
                        const isCurrentSim = Boolean(
                          primary && selectedGroupAssignSet.has(primary.assignmentId)
                        );
                        const isOtherSim = Boolean(
                          primary && !isCurrentSim && allSimAssignSet.has(primary.assignmentId)
                        );
                        const isMovingSource = Boolean(
                          movingFromSlot &&
                            movingFromSlot.day === dIdx &&
                            movingFromSlot.period === p
                        );

                        let bg = dIdx % 2 === 1 ? 'bg-[#CFFAFE]/70' : 'bg-white';
                        if (isMovingSource && isCurrentSim) {
                          bg = 'bg-[#00FF00] text-slate-950 font-extrabold ring-2 ring-inset ring-blue-700';
                        } else if (isCurrentSim) {
                          bg = 'bg-[#FF0000] text-white font-extrabold';
                        } else if (primary?.locked) {
                          bg = 'bg-[#FFFF00] text-slate-950 font-semibold';
                        } else if (isOtherSim) {
                          bg = 'bg-[#FFA07A] text-slate-950 font-semibold';
                        }

                        const label = primary
                          ? `${classMap.get(primary.classId)?.name || primary.classId} ${subjectMap.get(primary.subjectId)?.shortName || ''}`
                          : '';

                        return (
                          <td
                            key={`${dIdx}-${gt.id}`}
                            onClick={() => {
                              if (movingFromSlot) {
                                moveSelectedGroupSlot(
                                  movingFromSlot.day,
                                  movingFromSlot.period,
                                  dIdx,
                                  p
                                );
                              } else if (isCurrentSim) {
                                setMovingFromSlot({ day: dIdx, period: p });
                                setStatusMsg(
                                  `이동할 동시수업 선택 (${project.meta.days[dIdx]}${p + 1}교시) — 이동할 목표 교시를 클릭하세요.`
                                );
                              }
                            }}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              setCtxMenu({
                                x: Math.min(e.clientX, window.innerWidth - 220),
                                y: Math.min(e.clientY, window.innerHeight - 250),
                                day: dIdx,
                                period: p,
                                teacherId: gt.id,
                                cell: primary,
                              });
                            }}
                            className={`border border-slate-400 px-1 py-1.5 text-center whitespace-nowrap cursor-pointer hover:opacity-90 ${bg}`}
                          >
                            {primary ? label : isForb ? 'X' : ''}
                          </td>
                        );
                      })
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* BOTTOM HALF: 동시수업 등록부 (좌) + 가이드/모의실행 (중) + 액션 버튼 (우) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5">
        {/* 동시수업 등록부 (`동시수업/06_BIN0006.bmp.png`) */}
        <div className="lg:col-span-6 bg-white border border-slate-400 rounded-md overflow-hidden shadow-2xs flex flex-col max-h-[300px]">
          <div className="bg-[#F1F5F9] border-b border-slate-400 px-2.5 py-1 flex items-center justify-between text-xs">
            <span className="font-extrabold text-slate-900">
              동시수업 등록부 ({project.simultaneousGroups.length}개 그룹)
            </span>
            <span className="text-[10px] text-slate-500">클릭 시 상단 시간표 즉시 전환</span>
          </div>
          <div className="flex-1 overflow-auto">
            <table className="w-full text-[11px] border-collapse">
              <thead className="sticky top-0 bg-[#E2E8F0] text-slate-900">
                <tr>
                  <th className="border-b border-r border-slate-300 py-1 px-1 w-8">순</th>
                  <th className="border-b border-r border-slate-300 py-1 px-1 w-11">배정</th>
                  <th className="border-b border-r border-slate-300 py-1 px-1 w-9">시수</th>
                  <th className="border-b border-r border-slate-300 py-1 px-1 w-14">연속</th>
                  <th className="border-b border-r border-slate-300 py-1 px-1.5 text-left">그룹명</th>
                  <th className="border-b border-r border-slate-300 py-1 px-1.5 text-left">과목/학급</th>
                  <th className="border-b border-slate-300 py-1 px-1 w-16">조작</th>
                </tr>
              </thead>
              <tbody>
                {project.simultaneousGroups.map((grp, idx) => {
                  const active = selectedGroup?.id === grp.id;
                  const placedCnt = (groupPlacedSlotsMap.get(grp.id) || []).length;
                  const preview = grp.assignmentIds
                    .slice(0, 4)
                    .map((aid) => {
                      const a = assignMap.get(aid);
                      if (!a) return '';
                      return `${classMap.get(a.classId)?.name || ''}${subjectMap.get(a.subjectId)?.shortName || ''}`;
                    })
                    .filter(Boolean)
                    .join(' ');

                  return (
                    <tr
                      key={grp.id}
                      onClick={() => {
                        setSelectedGroupId(grp.id);
                        setMovingFromSlot(null);
                      }}
                      className={`cursor-pointer ${
                        active ? 'bg-[#0078D7] text-white font-bold' : 'hover:bg-blue-50 text-slate-800'
                      }`}
                    >
                      <td className="border-b border-r border-slate-200 py-1 px-1 text-center">
                        {String(idx + 1).padStart(2, '0')}
                      </td>
                      <td
                        className={`border-b border-r border-slate-200 py-1 px-1 text-center font-bold ${
                          placedCnt >= grp.hours
                            ? active
                              ? 'text-emerald-200'
                              : 'text-emerald-700'
                            : active
                            ? 'text-yellow-200'
                            : 'text-rose-600'
                        }`}
                      >
                        {placedCnt}/{grp.hours}
                      </td>
                      <td className="border-b border-r border-slate-200 py-1 px-1 text-center">
                        {grp.hours}
                      </td>
                      <td
                        className="border-b border-r border-slate-200 py-0.5 px-1 text-center"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <select
                          value={grp.consecutive || 1}
                          onChange={(e) => {
                            const val = Number(e.target.value) as 1 | 2 | 3;
                            onChange(
                              {
                                ...project,
                                simultaneousGroups: project.simultaneousGroups.map((g) =>
                                  g.id === grp.id ? { ...g, consecutive: val } : g
                                ),
                              },
                              true
                            );
                          }}
                          className="text-[10px] bg-white text-slate-800 border border-slate-300 rounded px-0.5"
                        >
                          <option value={1}>안함</option>
                          <option value={2}>2시간</option>
                          <option value={3}>3시간</option>
                        </select>
                      </td>
                      <td className="border-b border-r border-slate-200 py-1 px-1.5 whitespace-nowrap">
                        {grp.name}
                      </td>
                      <td className="border-b border-r border-slate-200 py-1 px-1.5 truncate max-w-[180px]">
                        {preview}
                        {grp.assignmentIds.length > 4 ? ` 외 ${grp.assignmentIds.length - 4}` : ''}
                      </td>
                      <td
                        className="border-b border-slate-200 py-0.5 px-1 text-center"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-0.5">
                          <button
                            onClick={() => moveGroupOrder(grp.id, -1)}
                            className="p-0.5 hover:bg-slate-200 rounded text-slate-600 bg-white/80"
                            title="위로"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            onClick={() => moveGroupOrder(grp.id, 1)}
                            className="p-0.5 hover:bg-slate-200 rounded text-slate-600 bg-white/80"
                            title="아래로"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                          <button
                            onClick={() => deleteGroup(grp.id)}
                            className="p-0.5 hover:bg-rose-100 rounded text-rose-600 bg-white/80"
                            title="삭제"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* 중앙 컴시간 안내 박스 + 모의실행 */}
        <div className="lg:col-span-4 bg-[#FFFFE6] border border-slate-400 rounded-md p-3 text-[11px] text-slate-800 flex flex-col justify-between gap-2">
          <div className="space-y-1 leading-relaxed">
            <div>
              ● <strong className="bg-yellow-200 px-0.5">동시수업이란</strong> 2명 이상 교사가 같은 교시에 다른 반에서 동시에 수업(고교학점제 선택타임·수준별 이동수업)하는 것을 말합니다.
            </div>
            <div>
              ● <strong className="bg-yellow-200 px-0.5">[동시수업 등록하기]</strong>로 새 동시수업 그룹을 추가하고, <strong className="bg-yellow-200 px-0.5">[동시수업 자동배정]</strong>으로 작성합니다.
            </div>
            <div>
              ● <strong className="bg-yellow-200 px-0.5">수동 이동</strong>: 상단 표에서 빨간 교시 클릭 → 이동할 교시 클릭 (속성 없는 일반수업은 자동 삭제 후 우선 이동).
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-amber-300">
            <span className="text-[10px] bg-yellow-200 px-1.5 py-0.5 font-bold">
              ※ 잘 안 맞춰지면 [모의실행]을 확인하세요.
            </span>
            <button
              onClick={() => setSimModalOpen(true)}
              className="px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-500 rounded font-extrabold text-slate-900 flex items-center gap-1 shrink-0"
            >
              <Activity className="w-3.5 h-3.5 text-blue-700" /> 모의실행
            </button>
          </div>
        </div>

        {/* 우측 컴시간 제어 버튼 스택 */}
        <div className="lg:col-span-2 bg-[#ECEFF4] border border-slate-400 rounded-md p-2 flex flex-col justify-between gap-1.5 text-xs">
          <button
            onClick={handleClearSimSchedule}
            className="w-full py-1.5 bg-white hover:bg-slate-100 border border-slate-400 rounded font-bold text-slate-800 flex items-center justify-center gap-1"
          >
            <RotateCcw className="w-3.5 h-3.5" /> 배정초기화
          </button>
          <label className="flex items-center gap-1 bg-[#FFFF00] border border-amber-500 px-1.5 py-1 rounded text-[10px] font-extrabold text-slate-900 cursor-pointer">
            <input
              type="checkbox"
              checked={ignoreLocked}
              onChange={(e) => setIgnoreLocked(e.target.checked)}
            />
            이동금지 무시 동시배정
          </label>
          <button
            onClick={handleAutoAssignAllSim}
            disabled={running}
            className="w-full py-2 bg-white hover:bg-blue-50 border-2 border-slate-500 rounded font-extrabold text-slate-900 flex items-center justify-center gap-1"
          >
            <Sparkles className="w-3.5 h-3.5 text-blue-700" /> 동시수업 자동배정
          </button>
          <button
            onClick={handleAutoAssignSelectedGroup}
            disabled={running || !selectedGroup}
            className="w-full py-1.5 bg-blue-700 hover:bg-blue-800 text-white rounded font-bold text-[11px]"
          >
            선택 그룹만 자동배정
          </button>
          <button
            onClick={() => setRegisterOpen(true)}
            className="w-full py-2 bg-white hover:bg-emerald-50 border-2 border-emerald-600 rounded font-extrabold text-emerald-900 flex items-center justify-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" /> 동시수업 등록하기
          </button>
        </div>
      </div>

      {/* 우클릭 메뉴 (`동시수업/03_BIN0003.bmp.png`) */}
      {ctxMenu && (
        <div
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          className="fixed z-50 w-52 bg-white border border-slate-400 rounded-md shadow-2xl py-1 text-xs text-slate-800"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onClick={() => {
              setCtxMenu(null);
              handleAutoAssignSelectedGroup();
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-blue-50 font-semibold"
          >
            동시수업 자동배정(선택)
          </button>
          <button
            onClick={() => {
              setCtxMenu(null);
              handleAutoAssignAllSim();
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-blue-50 font-semibold"
          >
            동시수업 자동배정(전체)
          </button>
          <button
            onClick={() => {
              setCtxMenu(null);
              handleClearSimSchedule();
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-rose-50 text-rose-700"
          >
            동시수업 초기화
          </button>
          <div className="my-1 border-t border-slate-200" />
          {ctxMenu.cell && (
            <button
              onClick={() => {
                onChange(toggleCellBundleLock(project, ctxMenu.cell!), true);
                setCtxMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-amber-50 flex items-center gap-1.5"
            >
              {ctxMenu.cell.locked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
              이동금지 설정/해제
            </button>
          )}
          <button
            onClick={() => {
              onChange(
                toggleTeacherForbiddenSlot(project, ctxMenu.teacherId, ctxMenu.day, ctxMenu.period),
                true
              );
              setCtxMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-slate-100 flex items-center gap-1.5"
          >
            <Ban className="w-3.5 h-3.5 text-rose-600" /> 배정금지(X) 설정/해제
          </button>
        </div>
      )}

      {/* `동시수업 등록하기` 모달 (원 컴시간 과목×반 표에서 [ ○ ] 클릭 선택!) */}
      {registerOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border-2 border-slate-600 rounded-xl shadow-2xl max-w-5xl w-full max-h-[88vh] flex flex-col overflow-hidden text-xs">
            <div className="bg-slate-800 text-white px-4 py-2.5 flex items-center justify-between">
              <span className="font-bold text-sm">동시수업 등록하기 (과목×반 교사 클릭 시 [ ○ ] 표시)</span>
              <button onClick={() => setRegisterOpen(false)} className="p-1 hover:bg-slate-700 rounded">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1">
                {[1, 2, 3].map((g) => (
                  <button
                    key={g}
                    onClick={() => {
                      setRegGrade(g);
                      setRegSelectedAssignIds([]);
                    }}
                    className={`px-3 py-1 rounded font-bold ${
                      regGrade === g ? 'bg-blue-700 text-white' : 'bg-white border border-slate-300'
                    }`}
                  >
                    {g}학년
                  </button>
                ))}
              </div>
              <input
                value={regName}
                onChange={(e) => setRegName(e.target.value)}
                placeholder="동시그룹명 (예: 2학년 선택 F타임)"
                className="px-2.5 py-1 border border-slate-300 rounded bg-white w-56"
              />
              <label className="flex items-center gap-1 font-semibold">
                연속시수:
                <select
                  value={regConsecutive}
                  onChange={(e) => setRegConsecutive(Number(e.target.value) as 1 | 2 | 3)}
                  className="border border-slate-300 rounded px-2 py-1 bg-white"
                >
                  <option value={1}>연속안함</option>
                  <option value={2}>2연강</option>
                  <option value={3}>3연강</option>
                </select>
              </label>
              <span className="ml-auto font-bold text-blue-700">
                선택됨: {regSelectedAssignIds.length}개 학급/교사
              </span>
            </div>

            <div className="flex-1 overflow-auto p-3">
              <table className="w-full text-[11px] border-collapse">
                <thead className="sticky top-0 bg-slate-100">
                  <tr>
                    <th className="border border-slate-300 py-1.5 px-2 text-left min-w-[110px]">과목</th>
                    {regGradeClasses.map((c) => (
                      <th key={c.id} className="border border-slate-300 py-1.5 px-1 min-w-[60px]">
                        {c.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {regMatrixRows.map((row) => (
                    <tr key={row.subjectId}>
                      <td className="border border-slate-300 py-1 px-2 font-bold bg-slate-50">
                        {row.subject?.shortName}
                      </td>
                      {regGradeClasses.map((c) => {
                        const list = row.byClass.get(c.id) || [];
                        return (
                          <td key={c.id} className="border border-slate-300 p-0.5 text-center">
                            {list.map((a) => {
                              const picked = regSelectedAssignIds.includes(a.id);
                              const tName = teacherMap.get(a.teacherId)?.name || '';
                              return (
                                <button
                                  key={a.id}
                                  onClick={() =>
                                    setRegSelectedAssignIds((prev) =>
                                      prev.includes(a.id)
                                        ? prev.filter((x) => x !== a.id)
                                        : [...prev, a.id]
                                    )
                                  }
                                  className={`w-full py-1 px-0.5 rounded text-[10px] leading-tight transition ${
                                    picked
                                      ? 'bg-[#FFFF00] font-extrabold text-slate-950 ring-1 ring-amber-600'
                                      : 'hover:bg-blue-50 text-slate-700'
                                  }`}
                                >
                                  {picked ? `○${tName}` : `${a.hours}${tName}`}
                                </button>
                              );
                            })}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="p-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                onClick={() => setRegisterOpen(false)}
                className="px-4 py-1.5 bg-white border border-slate-300 rounded-lg font-bold"
              >
                취소
              </button>
              <button
                onClick={handleCreateSimGroup}
                className="px-4 py-1.5 bg-blue-700 hover:bg-blue-800 text-white rounded-lg font-bold"
              >
                동시수업 등록부에 넣기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* `모의실행` 진단 모달 */}
      {simModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border-2 border-slate-600 rounded-xl shadow-2xl max-w-2xl w-full max-h-[80vh] flex flex-col overflow-hidden text-xs">
            <div className="bg-slate-800 text-white px-4 py-2.5 flex items-center justify-between">
              <span className="font-bold">동시수업 모의실행 (배정 가능성 및 교사 겹침 진단)</span>
              <button onClick={() => setSimModalOpen(false)} className="p-1 hover:bg-slate-700 rounded">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-4">
              <table className="w-full border-collapse text-[11px]">
                <thead className="bg-slate-100">
                  <tr>
                    <th className="border border-slate-300 py-1.5 px-2 text-left">그룹명</th>
                    <th className="border border-slate-300 py-1.5 px-2">교사수</th>
                    <th className="border border-slate-300 py-1.5 px-2">배정/시수</th>
                    <th className="border border-slate-300 py-1.5 px-2">가용교시</th>
                    <th className="border border-slate-300 py-1.5 px-2">타그룹 겹침</th>
                    <th className="border border-slate-300 py-1.5 px-2">판정</th>
                  </tr>
                </thead>
                <tbody>
                  {simDiagnostics.map((d) => (
                    <tr key={d.group.id} className="text-center">
                      <td className="border border-slate-300 py-1 px-2 text-left font-bold">
                        {d.group.name}
                      </td>
                      <td className="border border-slate-300 py-1 px-2">{d.teacherCount}명</td>
                      <td className="border border-slate-300 py-1 px-2">
                        {d.placedCount}/{d.group.hours}
                      </td>
                      <td className="border border-slate-300 py-1 px-2">{d.feasibleSlots}교시</td>
                      <td className="border border-slate-300 py-1 px-2">{d.overlapGroups}개</td>
                      <td
                        className={`border border-slate-300 py-1 px-2 font-bold ${
                          d.risk === '주의' ? 'bg-amber-100 text-amber-900' : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {d.risk}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
