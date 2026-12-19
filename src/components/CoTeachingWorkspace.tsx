import React, { useState, useMemo } from 'react';
import {
  Users,
  Sparkles,
  Plus,
  Trash2,
  Lock,
  Grid3X3,
  CheckCircle2,
} from 'lucide-react';
import type {
  TimetableProject,
  CoTeachingPair,
  ScheduleCell,
  TeachingAssignment,
} from '../types/timetable';
import { getGradeMaxPeriod } from '../engine/diagnostics';

interface Props {
  project: TimetableProject;
  onChange: (next: TimetableProject, pushHistory?: boolean) => void;
}

type SubMode = 'coteach' | 'batch';

/**
 * Authentic Comcigan:
 * 1. `복수수업(복수교사) 배정` — 2 teachers co-teaching the same class & subject at the same period
 *    (주교사 + 복수교사, 최대 2명, 공통 가용 교시 형광초록 표시 + 원클릭 배정 + 자동배정)
 * 2. `일괄배정하기` (`일괄배정.hwp`) — Assign multiple classes at a chosen (grade, day, period) with `[ ○ ]`
 *    and automatic 이동금지(🔒) locking (창체/동아리/자율/선택 고정교시)
 */
export const CoTeachingWorkspace: React.FC<Props> = ({ project, onChange }) => {
  const [subMode, setSubMode] = useState<SubMode>('coteach');
  const [statusMsg, setStatusMsg] = useState('');

  // --- Co-teaching (복수수업) state ---
  const coPairs = project.coTeachingPairs || [];
  const [selectedPairId, setSelectedPairId] = useState<string>(coPairs[0]?.id || '');
  const [formGrade, setFormGrade] = useState<number>(1);
  const [formAssignId, setFormAssignId] = useState<string>('');
  const [formSecondaryTeacherId, setFormSecondaryTeacherId] = useState<string>('');

  // --- Batch assign (일괄배정) state ---
  const [batchGrade, setBatchGrade] = useState<number>(3);
  const [batchDay, setBatchDay] = useState<number>(2); // 수요일
  const [batchPeriod, setBatchPeriod] = useState<number>(1); // 2교시

  const teacherMap = useMemo(() => new Map(project.teachers.map((t) => [t.id, t])), [project.teachers]);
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

  const selectedPair = coPairs.find((p) => p.id === selectedPairId) || coPairs[0] || null;

  // Assignments available for the selected grade in new co-teaching form
  const gradeAssignments = useMemo(() => {
    const cIds = new Set(project.classes.filter((c) => c.grade === formGrade).map((c) => c.id));
    return project.assignments.filter((a) => cIds.has(a.classId));
  }, [project.assignments, project.classes, formGrade]);

  const addCoTeachingPair = () => {
    const baseAssign = assignMap.get(formAssignId);
    if (!baseAssign || !formSecondaryTeacherId) {
      setStatusMsg('주교사 담당 수업과 복수교사를 모두 선택해 주세요.');
      return;
    }
    if (baseAssign.teacherId === formSecondaryTeacherId) {
      setStatusMsg('주교사와 복수교사는 서로 다른 교사여야 합니다.');
      return;
    }
    if (coPairs.some((p) => p.primaryAssignmentId === baseAssign.id)) {
      setStatusMsg('복수교사는 한 과목·학급당 1명만(총 2인) 등록할 수 있습니다.');
      return;
    }
    const cls = classMap.get(baseAssign.classId);
    const subj = subjectMap.get(baseAssign.subjectId);
    const newPair: CoTeachingPair = {
      id: `CO_${Date.now().toString(36)}`,
      name: `${cls?.name || baseAssign.classId} ${subj?.shortName || ''} 복수수업`,
      grade: cls?.grade || formGrade,
      classId: baseAssign.classId,
      subjectId: baseAssign.subjectId,
      primaryAssignmentId: baseAssign.id,
      primaryTeacherId: baseAssign.teacherId,
      secondaryTeacherId: formSecondaryTeacherId,
      hours: baseAssign.hours,
    };
    onChange(
      {
        ...project,
        coTeachingPairs: [...coPairs, newPair],
        updatedAt: new Date().toISOString(),
        version: project.version + 1,
      },
      true
    );
    setSelectedPairId(newPair.id);
    setStatusMsg(`복수수업 '${newPair.name}' 등록 완료! 아래 시간표의 초록 교시를 클릭하거나 [복수수업 자동배정]을 실행하세요.`);
  };

  const deleteCoTeachingPair = (pair: CoTeachingPair) => {
    // Also remove secondary co-teaching cells tagged with `CO_${pair.id}`
    onChange(
      {
        ...project,
        coTeachingPairs: coPairs.filter((p) => p.id !== pair.id),
        schedule: project.schedule.filter((c) => c.assignmentId !== `CO_SEC_${pair.id}`),
        updatedAt: new Date().toISOString(),
        version: project.version + 1,
      },
      true
    );
    setStatusMsg(`복수수업 '${pair.name}'을 삭제했습니다.`);
  };

  // Count how many slots have BOTH primary & secondary teachers scheduled together for a pair
  const getCoPairPlacedSlots = (pair: CoTeachingPair): string[] => {
    const slots: string[] = [];
    for (let d = 0; d < 5; d++) {
      for (let p = 0; p < 7; p++) {
        const hasP = (byTeacherSlot.get(`${pair.primaryTeacherId}|${d}|${p}`) || []).some(
          (c) => c.classId === pair.classId && c.subjectId === pair.subjectId
        );
        const hasS = (byTeacherSlot.get(`${pair.secondaryTeacherId}|${d}|${p}`) || []).some(
          (c) => c.classId === pair.classId && c.subjectId === pair.subjectId
        );
        if (hasP && hasS) slots.push(`${d}-${p}`);
      }
    }
    return slots;
  };

  const canPlaceCoPairAt = (pair: CoTeachingPair, d: number, p: number): boolean => {
    if (p >= getGradeMaxPeriod(project, pair.grade, d)) return false;
    const t1 = teacherMap.get(pair.primaryTeacherId);
    const t2 = teacherMap.get(pair.secondaryTeacherId);
    if (t1?.forbiddenSlots.includes(`${d}-${p}`) || t2?.forbiddenSlots.includes(`${d}-${p}`)) {
      return false;
    }
    // Check if class is free (or already has this exact pair's primary cell)
    const clsCells = byClassSlot.get(`${pair.classId}|${d}|${p}`) || [];
    const clsConflict = clsCells.some(
      (c) =>
        !(
          c.subjectId === pair.subjectId &&
          (c.teacherId === pair.primaryTeacherId || c.teacherId === pair.secondaryTeacherId)
        )
    );
    if (clsConflict) return false;

    const t1Cells = byTeacherSlot.get(`${pair.primaryTeacherId}|${d}|${p}`) || [];
    const t1Busy = t1Cells.some((c) => c.classId !== pair.classId || c.subjectId !== pair.subjectId);
    if (t1Busy) return false;

    const t2Cells = byTeacherSlot.get(`${pair.secondaryTeacherId}|${d}|${p}`) || [];
    const t2Busy = t2Cells.some((c) => c.classId !== pair.classId || c.subjectId !== pair.subjectId);
    if (t2Busy) return false;

    return true;
  };

  // Toggle placing/removing a co-teaching pair at (d, p)
  const toggleCoPairSlot = (pair: CoTeachingPair, d: number, p: number) => {
    const placedSlots = getCoPairPlacedSlots(pair);
    const key = `${d}-${p}`;
    if (placedSlots.includes(key)) {
      // Remove both primary and secondary cells at (d, p)
      const nextSchedule = project.schedule.filter(
        (c) =>
          !(
            c.day === d &&
            c.period === p &&
            c.classId === pair.classId &&
            c.subjectId === pair.subjectId &&
            (c.teacherId === pair.primaryTeacherId || c.teacherId === pair.secondaryTeacherId)
          )
      );
      onChange({ ...project, schedule: nextSchedule, updatedAt: new Date().toISOString() }, true);
      setStatusMsg(`${pair.name} ${project.meta.days[d]}${p + 1}교시 복수배정 해제`);
      return;
    }

    if (!canPlaceCoPairAt(pair, d, p)) {
      setStatusMsg('두 교사와 해당 학급이 모두 비어 있는 교시에만 복수수업을 배정할 수 있습니다.');
      return;
    }

    const nextSchedule = [...project.schedule];
    const hasP = (byTeacherSlot.get(`${pair.primaryTeacherId}|${d}|${p}`) || []).some(
      (c) => c.classId === pair.classId && c.subjectId === pair.subjectId
    );
    const hasS = (byTeacherSlot.get(`${pair.secondaryTeacherId}|${d}|${p}`) || []).some(
      (c) => c.classId === pair.classId && c.subjectId === pair.subjectId
    );
    if (!hasP) {
      nextSchedule.push({
        id: `CO_P_${pair.id}_${d}_${p}_${Math.random().toString(36).slice(2, 5)}`,
        classId: pair.classId,
        day: d,
        period: p,
        teacherId: pair.primaryTeacherId,
        subjectId: pair.subjectId,
        assignmentId: pair.primaryAssignmentId,
        locked: true,
      });
    }
    if (!hasS) {
      nextSchedule.push({
        id: `CO_S_${pair.id}_${d}_${p}_${Math.random().toString(36).slice(2, 5)}`,
        classId: pair.classId,
        day: d,
        period: p,
        teacherId: pair.secondaryTeacherId,
        subjectId: pair.subjectId,
        assignmentId: `CO_SEC_${pair.id}`,
        locked: true,
      });
    }
    onChange(
      { ...project, schedule: nextSchedule, updatedAt: new Date().toISOString(), version: project.version + 1 },
      true
    );
    setStatusMsg(`${pair.name} ${project.meta.days[d]}${p + 1}교시 복수수업 동시 배정 완료 (자동 잠금 🔒)`);
  };

  // Auto-assign all registered Co-teaching pairs (`복수교사 자동배정`)
  const handleAutoAssignCoPairs = () => {
    if (coPairs.length === 0) {
      setStatusMsg('등록된 복수수업이 없습니다. 먼저 복수수업을 등록해 주세요.');
      return;
    }
    let nextSchedule = [...project.schedule];
    let placedTotal = 0;

    for (const pair of coPairs) {
      // Remove any existing un-paired primary or secondary cells for this pair before clean pairing
      nextSchedule = nextSchedule.filter(
        (c) => c.assignmentId !== pair.primaryAssignmentId && c.assignmentId !== `CO_SEC_${pair.id}`
      );
      const usedDays = new Set<number>();
      let placed = 0;

      for (let h = 0; h < pair.hours; h++) {
        let best: { d: number; p: number; score: number } | null = null;
        for (let d = 0; d < 5; d++) {
          const maxP = getGradeMaxPeriod(project, pair.grade, d);
          for (let p = 0; p < maxP; p++) {
            const t1 = teacherMap.get(pair.primaryTeacherId);
            const t2 = teacherMap.get(pair.secondaryTeacherId);
            if (t1?.forbiddenSlots.includes(`${d}-${p}`) || t2?.forbiddenSlots.includes(`${d}-${p}`)) {
              continue;
            }
            const busy = nextSchedule.some(
              (c) =>
                c.day === d &&
                c.period === p &&
                (c.classId === pair.classId ||
                  c.teacherId === pair.primaryTeacherId ||
                  c.teacherId === pair.secondaryTeacherId)
            );
            if (busy) continue;
            const sc = (usedDays.has(d) ? 50 : 0) + p;
            if (!best || sc < best.score) best = { d, p, score: sc };
          }
        }
        if (best) {
          usedDays.add(best.d);
          placed++;
          placedTotal++;
          nextSchedule.push(
            {
              id: `CO_P_${pair.id}_${best.d}_${best.p}_${placedTotal}`,
              classId: pair.classId,
              day: best.d,
              period: best.p,
              teacherId: pair.primaryTeacherId,
              subjectId: pair.subjectId,
              assignmentId: pair.primaryAssignmentId,
              locked: true,
            },
            {
              id: `CO_S_${pair.id}_${best.d}_${best.p}_${placedTotal}`,
              classId: pair.classId,
              day: best.d,
              period: best.p,
              teacherId: pair.secondaryTeacherId,
              subjectId: pair.subjectId,
              assignmentId: `CO_SEC_${pair.id}`,
              locked: true,
            }
          );
        }
      }
    }

    onChange(
      { ...project, schedule: nextSchedule, updatedAt: new Date().toISOString(), version: project.version + 1 },
      true
    );
    setStatusMsg(`복수수업 자동배정 완료! 총 ${placedTotal}개 공동수업 교시 배정 (자동 이동금지 🔒)`);
  };

  // --- Batch Assignment (`일괄배정하기` — `일괄배정/01_BIN0001.bmp.png`) ---
  const batchClasses = useMemo(
    () => project.classes.filter((c) => c.grade === batchGrade),
    [project.classes, batchGrade]
  );

  const batchMatrixRows = useMemo(() => {
    const clsSet = new Set(batchClasses.map((c) => c.id));
    const bySubj = new Map<string, Map<string, TeachingAssignment[]>>();
    project.assignments.forEach((a) => {
      if (!clsSet.has(a.classId)) return;
      if (!bySubj.has(a.subjectId)) bySubj.set(a.subjectId, new Map());
      const cm = bySubj.get(a.subjectId)!;
      const arr = cm.get(a.classId) || [];
      arr.push(a);
      cm.set(a.classId, arr);
    });
    return Array.from(bySubj.entries()).map(([sid, byCls]) => ({
      subjectId: sid,
      subject: subjectMap.get(sid),
      byClass: byCls,
    }));
  }, [project.assignments, batchClasses, subjectMap]);

  const toggleBatchAssignCell = (a: TeachingAssignment) => {
    const existing = project.schedule.find(
      (c) => c.day === batchDay && c.period === batchPeriod && c.assignmentId === a.id
    );
    if (existing) {
      onChange(
        {
          ...project,
          schedule: project.schedule.filter((c) => c.id !== existing.id),
          updatedAt: new Date().toISOString(),
        },
        true
      );
      setStatusMsg(
        `일괄배정 해제: ${classMap.get(a.classId)?.name} ${subjectMap.get(a.subjectId)?.shortName}`
      );
      return;
    }

    // Remove any existing conflicting cell in that class or teacher at (batchDay, batchPeriod) and place locked cell!
    const t = teacherMap.get(a.teacherId);
    const nextSchedule = project.schedule.filter((c) => {
      if (c.day !== batchDay || c.period !== batchPeriod) return true;
      if (c.classId === a.classId) return false;
      if (!t?.isVirtual && c.teacherId === a.teacherId) return false;
      return true;
    });
    nextSchedule.push({
      id: `BATCH_${a.id}_${batchDay}_${batchPeriod}_${Math.random().toString(36).slice(2, 6)}`,
      classId: a.classId,
      day: batchDay,
      period: batchPeriod,
      teacherId: a.teacherId,
      subjectId: a.subjectId,
      assignmentId: a.id,
      locked: true, // 일괄배정 교시는 자동으로 이동금지 설정
    });
    onChange(
      { ...project, schedule: nextSchedule, updatedAt: new Date().toISOString(), version: project.version + 1 },
      true
    );
    setStatusMsg(
      `일괄배정 완료(🔒 자동잠금): ${project.meta.days[batchDay]}${batchPeriod + 1}교시 ${classMap.get(a.classId)?.name} ${subjectMap.get(a.subjectId)?.shortName}(${t?.name})`
    );
  };

  const batchPlacedAtSlot = useMemo(() => {
    const clsSet = new Set(batchClasses.map((c) => c.id));
    return project.schedule.filter(
      (c) => c.day === batchDay && c.period === batchPeriod && clsSet.has(c.classId)
    );
  }, [project.schedule, batchClasses, batchDay, batchPeriod]);

  return (
    <div className="flex flex-col gap-3 select-none">
      {/* Sub-mode Toggle Bar */}
      <div className="bg-white border border-slate-300 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setSubMode('coteach')}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-extrabold transition ${
              subMode === 'coteach'
                ? 'bg-blue-700 text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Users className="w-4 h-4" /> 복수수업(복수교사) 배정 ({coPairs.length})
          </button>
          <button
            onClick={() => setSubMode('batch')}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-extrabold transition ${
              subMode === 'batch'
                ? 'bg-blue-700 text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Grid3X3 className="w-4 h-4" /> 일괄배정하기 (창체·고정교시)
          </button>
        </div>
        <span className="text-xs font-semibold text-blue-800 truncate">
          {statusMsg ||
            (subMode === 'coteach'
              ? '복수수업: 1개 학급·과목에 2명의 교사(주교사+복수교사)가 동시에 입실하는 공동수업을 등록·배정합니다.'
              : '일괄배정: 특정 학년·요일·교시에 여러 학급을 [ ○ ] 클릭으로 한꺼번에 고정 배정(자동 잠금 🔒)합니다.')}
        </span>
      </div>

      {/* ================================================= */}
      {/* TAB 1: 복수수업 (복수교사 Co-teaching) 배정        */}
      {/* ================================================= */}
      {subMode === 'coteach' && (
        <div className="space-y-3">
          {/* Registration Bar */}
          <div className="bg-[#EEF2F7] border border-slate-300 rounded-xl p-3 flex flex-wrap items-end gap-2.5 text-xs">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">학년</label>
              <select
                value={formGrade}
                onChange={(e) => {
                  setFormGrade(Number(e.target.value));
                  setFormAssignId('');
                }}
                className="px-2.5 py-1.5 border border-slate-400 rounded bg-white font-semibold"
              >
                <option value={1}>1학년</option>
                <option value={2}>2학년</option>
                <option value={3}>3학년</option>
              </select>
            </div>
            <div className="flex-1 min-w-[220px]">
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                주교사 담당 수업 선택 (학급 · 과목 · 주교사)
              </label>
              <select
                value={formAssignId}
                onChange={(e) => setFormAssignId(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-400 rounded bg-white"
              >
                <option value="">-- 수업을 선택하세요 --</option>
                {gradeAssignments.map((a) => (
                  <option key={a.id} value={a.id}>
                    {classMap.get(a.classId)?.name} · {subjectMap.get(a.subjectId)?.shortName} (주교사:{' '}
                    {teacherMap.get(a.teacherId)?.name}, {a.hours}시수)
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-[170px]">
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                복수교사 (공동입실 교사)
              </label>
              <select
                value={formSecondaryTeacherId}
                onChange={(e) => setFormSecondaryTeacherId(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-400 rounded bg-white"
              >
                <option value="">-- 복수교사 선택 --</option>
                {project.teachers
                  .filter((t) => !t.isVirtual)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({teacherNoMap.get(t.id)})
                    </option>
                  ))}
              </select>
            </div>
            <button
              onClick={addCoTeachingPair}
              className="px-3.5 py-1.5 bg-blue-700 hover:bg-blue-800 text-white font-bold rounded-lg flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> 복수수업 등록
            </button>
            <button
              onClick={handleAutoAssignCoPairs}
              className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg flex items-center gap-1"
            >
              <Sparkles className="w-3.5 h-3.5" /> 복수수업 자동배정
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            {/* Left: 복수수업 등록부 */}
            <div className="lg:col-span-5 bg-white border border-slate-400 rounded-md overflow-hidden flex flex-col max-h-[420px]">
              <div className="bg-[#F1F5F9] border-b border-slate-400 px-3 py-1.5 font-extrabold text-xs text-slate-900">
                복수수업(복수교사) 등록부 ({coPairs.length}건)
              </div>
              <div className="flex-1 overflow-auto">
                <table className="w-full text-[11px] border-collapse">
                  <thead className="sticky top-0 bg-[#E2E8F0]">
                    <tr>
                      <th className="border-b border-r border-slate-300 py-1 px-1.5">학급</th>
                      <th className="border-b border-r border-slate-300 py-1 px-1.5">과목</th>
                      <th className="border-b border-r border-slate-300 py-1 px-1.5">주교사</th>
                      <th className="border-b border-r border-slate-300 py-1 px-1.5">복수교사</th>
                      <th className="border-b border-r border-slate-300 py-1 px-1.5">배정</th>
                      <th className="border-b border-slate-300 py-1 px-1">삭제</th>
                    </tr>
                  </thead>
                  <tbody>
                    {coPairs.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-slate-400">
                          등록된 복수수업이 없습니다. 위에서 주교사 수업과 복수교사를 선택해 등록하세요.
                        </td>
                      </tr>
                    ) : (
                      coPairs.map((pair) => {
                        const active = selectedPair?.id === pair.id;
                        const placedCnt = getCoPairPlacedSlots(pair).length;
                        return (
                          <tr
                            key={pair.id}
                            onClick={() => setSelectedPairId(pair.id)}
                            className={`cursor-pointer text-center ${
                              active ? 'bg-[#0078D7] text-white font-bold' : 'hover:bg-blue-50'
                            }`}
                          >
                            <td className="border-b border-r border-slate-200 py-1.5 px-1.5">
                              {classMap.get(pair.classId)?.name}
                            </td>
                            <td className="border-b border-r border-slate-200 py-1.5 px-1.5">
                              {subjectMap.get(pair.subjectId)?.shortName}
                            </td>
                            <td className="border-b border-r border-slate-200 py-1.5 px-1.5">
                              {teacherMap.get(pair.primaryTeacherId)?.name}
                            </td>
                            <td className="border-b border-r border-slate-200 py-1.5 px-1.5">
                              {teacherMap.get(pair.secondaryTeacherId)?.name}
                            </td>
                            <td className="border-b border-r border-slate-200 py-1.5 px-1.5 font-mono">
                              {placedCnt}/{pair.hours}
                            </td>
                            <td
                              className="border-b border-slate-200 py-1 px-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                onClick={() => deleteCoTeachingPair(pair)}
                                className="p-1 hover:bg-rose-100 rounded text-rose-600 bg-white/80"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Right: 복수교사 동시 시간표 비교 (2 teachers side by side + common green slots!) */}
            <div className="lg:col-span-7 bg-white border border-slate-400 rounded-md overflow-hidden p-3 space-y-2">
              {selectedPair ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-extrabold text-blue-900">
                      복수교사 동시 시간표: {selectedPair.name} (주:{' '}
                      {teacherMap.get(selectedPair.primaryTeacherId)?.name} + 복수:{' '}
                      {teacherMap.get(selectedPair.secondaryTeacherId)?.name})
                    </span>
                    <span className="text-[11px] text-emerald-700 font-bold">
                      형광초록 칸 클릭 → 두 교사 동시 배정 / 빨강 칸 클릭 → 해제
                    </span>
                  </div>

                  <table className="w-full text-[11px] border-collapse table-fixed">
                    <thead>
                      <tr className="bg-[#E2E8F0]">
                        <th className="border border-slate-400 py-1 w-10">교시</th>
                        {project.meta.days.map((d) => (
                          <th key={d} className="border border-slate-400 py-1 font-bold">
                            {d}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {[0, 1, 2, 3, 4, 5, 6].map((p) => (
                        <tr key={p}>
                          <td className="border border-slate-400 py-1.5 text-center font-bold bg-[#F8FAFC]">
                            {p + 1}
                          </td>
                          {project.meta.days.map((_, d) => {
                            const placed = getCoPairPlacedSlots(selectedPair).includes(`${d}-${p}`);
                            const canPlace = !placed && canPlaceCoPairAt(selectedPair, d, p);
                            const c1 = (byTeacherSlot.get(`${selectedPair.primaryTeacherId}|${d}|${p}`) || [])[0];
                            const c2 = (byTeacherSlot.get(`${selectedPair.secondaryTeacherId}|${d}|${p}`) || [])[0];

                            let bg = 'bg-white';
                            if (placed) bg = 'bg-[#FF0000] text-white font-extrabold cursor-pointer';
                            else if (canPlace) bg = 'bg-[#22FF22] text-slate-950 font-bold cursor-pointer hover:bg-emerald-400';

                            return (
                              <td
                                key={d}
                                onClick={() => toggleCoPairSlot(selectedPair, d, p)}
                                className={`border border-slate-400 p-1 text-center h-10 leading-tight ${bg}`}
                              >
                                {placed ? (
                                  <div>
                                    <div>🔒 복수배정</div>
                                    <div className="text-[10px]">
                                      {classMap.get(selectedPair.classId)?.name}{' '}
                                      {subjectMap.get(selectedPair.subjectId)?.shortName}
                                    </div>
                                  </div>
                                ) : canPlace ? (
                                  <span>배정가능</span>
                                ) : (
                                  <div className="text-[9px] text-slate-500">
                                    <div>
                                      주: {c1 ? `${classMap.get(c1.classId)?.name}${subjectMap.get(c1.subjectId)?.shortName}` : '-'}
                                    </div>
                                    <div>
                                      복: {c2 ? `${classMap.get(c2.classId)?.name}${subjectMap.get(c2.subjectId)?.shortName}` : '-'}
                                    </div>
                                  </div>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              ) : (
                <div className="py-16 text-center text-xs text-slate-400">
                  복수수업을 등록하고 선택하면 주교사·복수교사 공통 가용 시간표가 여기에 표시됩니다.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================= */}
      {/* TAB 2: 일괄배정하기 (`일괄배정/01_BIN0001.bmp.png`) */}
      {/* ================================================= */}
      {subMode === 'batch' && (
        <div className="space-y-2.5">
          <div className="bg-[#EEF2F7] border border-slate-300 rounded-xl px-4 py-2 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1">
                <span className="font-bold text-slate-700 mr-1">학년 선택:</span>
                {[1, 2, 3].map((g) => (
                  <button
                    key={g}
                    onClick={() => setBatchGrade(g)}
                    className={`px-3 py-1 rounded font-bold ${
                      batchGrade === g ? 'bg-blue-700 text-white' : 'bg-white border border-slate-300'
                    }`}
                  >
                    {g}학년
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1">
                <span className="font-bold text-slate-700 mr-1">요일:</span>
                {project.meta.days.map((d, idx) => (
                  <button
                    key={d}
                    onClick={() => setBatchDay(idx)}
                    className={`px-2.5 py-1 rounded font-bold ${
                      batchDay === idx ? 'bg-indigo-600 text-white' : 'bg-white border border-slate-300'
                    }`}
                  >
                    {d}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1">
                <span className="font-bold text-slate-700 mr-1">교시:</span>
                {[0, 1, 2, 3, 4, 5, 6].map((p) => (
                  <button
                    key={p}
                    onClick={() => setBatchPeriod(p)}
                    className={`px-2 py-1 rounded font-bold ${
                      batchPeriod === p ? 'bg-indigo-600 text-white' : 'bg-white border border-slate-300'
                    }`}
                  >
                    {p + 1}교시
                  </button>
                ))}
              </div>
            </div>
            <div className="font-extrabold text-blue-900">
              일괄배정( {batchGrade}학년 {project.meta.days[batchDay]}요일 {batchPeriod + 1}교시 ) —{' '}
              {batchPlacedAtSlot.length}학급 배정됨
            </div>
          </div>

          <div className="bg-white border border-slate-400 rounded-md overflow-auto max-h-[430px]">
            <table className="w-full text-[11px] border-collapse">
              <thead className="sticky top-0 bg-[#E2E8F0] z-10">
                <tr>
                  <th className="border border-slate-400 py-1.5 px-2 text-left min-w-[120px]">과목</th>
                  {batchClasses.map((c) => (
                    <th key={c.id} className="border border-slate-400 py-1.5 px-1 min-w-[64px]">
                      {c.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {batchMatrixRows.map((row) => (
                  <tr key={row.subjectId}>
                    <td className="border border-slate-300 py-1 px-2 font-bold bg-[#F8FAFC]">
                      {row.subject?.shortName}
                    </td>
                    {batchClasses.map((c) => {
                      const list = row.byClass.get(c.id) || [];
                      return (
                        <td key={c.id} className="border border-slate-300 p-0.5 text-center">
                          {list.map((a) => {
                            const isPlacedHere = project.schedule.some(
                              (sc) =>
                                sc.day === batchDay &&
                                sc.period === batchPeriod &&
                                sc.assignmentId === a.id
                            );
                            const tName = teacherMap.get(a.teacherId)?.name || '';
                            return (
                              <button
                                key={a.id}
                                onClick={() => toggleBatchAssignCell(a)}
                                className={`w-full py-1 px-0.5 rounded text-[10px] leading-tight transition ${
                                  isPlacedHere
                                    ? 'bg-[#FFFF00] font-extrabold text-slate-950 ring-1 ring-amber-600'
                                    : 'hover:bg-blue-50 text-slate-700'
                                }`}
                              >
                                {isPlacedHere ? `○${tName}` : `${a.hours}${tName}`}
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

          <div className="bg-[#FFFFE6] border border-amber-400 rounded-md px-3.5 py-2 text-[11px] text-slate-800 flex flex-wrap items-center justify-between gap-2">
            <span>
              ● 교사 셀 클릭 시 <strong className="bg-[#FFFF00] px-1">[ ○ ]</strong> 노란색으로 표시되며 해당 교시에 즉시 일괄배정 + <strong>이동금지(🔒)</strong>가 자동 설정됩니다.
            </span>
            <span className="inline-flex items-center gap-1 font-bold text-emerald-700">
              <CheckCircle2 className="w-3.5 h-3.5" /> 다시 클릭하면 일괄배정이 해제됩니다.
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
