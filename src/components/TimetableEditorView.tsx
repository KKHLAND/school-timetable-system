import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Sparkles,
  RotateCcw,
  Lock,
  Unlock,
  Trash2,
  Search,
  Layers,
  CheckCircle2,
  ArrowRightLeft,
  Ban,
  Users,
  Grid3X3,
  Columns2,
  ChevronDown,
  ChevronUp,
  Wand2,
  AlertTriangle,
} from 'lucide-react';
import type {
  TimetableProject,
  ScheduleCell,
  UnassignedUnit,
  SolverProgress,
} from '../types/timetable';
import {
  getUnassignedUnits,
  getGradeMaxPeriod,
  getMaxPeriodsForDay,
} from '../engine/diagnostics';
import {
  evaluateCellMoves,
  evaluateUnassignedPlacement,
  applyMoveSteps,
  placeUnassignedUnitAt,
  removeCellBundle,
  toggleCellBundleLock,
  toggleTeacherForbiddenSlot,
  getLinkedBundle,
  type DetailedMoveEvaluation,
} from '../engine/moveEngine';
import { runComciganAutoSolver, DEFAULT_SOLVER_OPTIONS } from '../engine/solver';
import { ComciganMoveWorkspace } from './ComciganMoveWorkspace';

interface Props {
  project: TimetableProject;
  onChange: (next: TimetableProject, pushHistory?: boolean) => void;
  focusTeacherId?: string;
  focusClassId?: string;
}

type BoardMode = 'comcigan' | 'teachers' | 'classes' | 'focus';

interface ContextMenuState {
  x: number;
  y: number;
  teacherId?: string;
  classId?: string;
  day: number;
  period: number;
  cell?: ScheduleCell;
}

export const TimetableEditorView: React.FC<Props> = ({
  project,
  onChange,
  focusTeacherId,
  focusClassId,
}) => {
  const [boardMode, setBoardMode] = useState<BoardMode>('comcigan');
  const [selectedTeacherId, setSelectedTeacherId] = useState<string>(
    focusTeacherId || project.teachers[0]?.id || ''
  );
  const [selectedClassId, setSelectedClassId] = useState<string>(
    focusClassId || project.classes[0]?.id || ''
  );
  const [gradeFilter, setGradeFilter] = useState<number | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [hideVirtual, setHideVirtual] = useState(true);
  const [dockOpen, setDockOpen] = useState(true);

  const [selectedCellId, setSelectedCellId] = useState<string | null>(null);
  const [selectedUnassigned, setSelectedUnassigned] = useState<UnassignedUnit | null>(null);
  const [hoveredSlotKey, setHoveredSlotKey] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [solverProgress, setSolverProgress] = useState<SolverProgress | null>(null);

  const rowRefs = useRef<Record<string, HTMLTableRowElement | null>>({});

  useEffect(() => {
    if (focusTeacherId) {
      setSelectedTeacherId(focusTeacherId);
      setTimeout(() => {
        rowRefs.current[`T_${focusTeacherId}`]?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
      }, 60);
    }
  }, [focusTeacherId]);

  useEffect(() => {
    if (focusClassId) {
      setSelectedClassId(focusClassId);
      setTimeout(() => {
        rowRefs.current[`C_${focusClassId}`]?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
      }, 60);
    }
  }, [focusClassId]);

  // Close context menu on click outside
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [contextMenu]);

  const teacherMap = useMemo(() => new Map(project.teachers.map((t) => [t.id, t])), [project.teachers]);
  const classMap = useMemo(() => new Map(project.classes.map((c) => [c.id, c])), [project.classes]);
  const subjectMap = useMemo(() => new Map(project.subjects.map((s) => [s.id, s])), [project.subjects]);
  const assignMap = useMemo(() => new Map(project.assignments.map((a) => [a.id, a])), [project.assignments]);

  const unassignedUnits = useMemo(() => getUnassignedUnits(project), [project]);

  const slotCols = useMemo(() => {
    const cols: { day: number; dayName: string; period: number }[] = [];
    project.meta.days.forEach((dayName, dIdx) => {
      const maxP = getMaxPeriodsForDay(project, dIdx);
      for (let p = 0; p < maxP; p++) {
        cols.push({ day: dIdx, dayName, period: p });
      }
    });
    return cols;
  }, [project]);

  const teacherStats = useMemo(() => {
    const req = new Map<string, number>();
    const placed = new Map<string, number>();
    project.assignments.forEach((a) => req.set(a.teacherId, (req.get(a.teacherId) || 0) + a.hours));
    project.schedule.forEach((c) => placed.set(c.teacherId, (placed.get(c.teacherId) || 0) + 1));
    return { req, placed };
  }, [project.assignments, project.schedule]);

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

  const selectedCell = useMemo(
    () => (selectedCellId ? project.schedule.find((c) => c.id === selectedCellId) || null : null),
    [project.schedule, selectedCellId]
  );

  const selectedBundleIds = useMemo(() => {
    if (!selectedCell) return new Set<string>();
    return new Set(getLinkedBundle(project, selectedCell).map((c) => c.id));
  }, [project, selectedCell]);

  // Evaluate moves for selected cell or unassigned item (`이동해도될까43M`)
  const moveEvals: Map<string, DetailedMoveEvaluation> | null = useMemo(() => {
    if (selectedCell) return evaluateCellMoves(project, selectedCell);
    if (selectedUnassigned) return evaluateUnassignedPlacement(project, selectedUnassigned);
    return null;
  }, [project, selectedCell, selectedUnassigned]);

  const hoveredEval = useMemo(
    () => (hoveredSlotKey && moveEvals ? moveEvals.get(hoveredSlotKey) || null : null),
    [hoveredSlotKey, moveEvals]
  );

  const hoverAffectedIds = useMemo(
    () => new Set(hoveredEval?.affectedCellIds || []),
    [hoveredEval]
  );

  // Keyboard shortcuts: Esc, Delete, L
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') {
        setSelectedCellId(null);
        setSelectedUnassigned(null);
        setHoveredSlotKey(null);
        setContextMenu(null);
      } else if (e.key === 'Delete' && selectedCell) {
        e.preventDefault();
        onChange(removeCellBundle(project, selectedCell), true);
        setSelectedCellId(null);
        setStatusMessage('선택 수업을 미배정으로 이동했습니다.');
      } else if ((e.key === 'l' || e.key === 'L') && selectedCell) {
        e.preventDefault();
        onChange(toggleCellBundleLock(project, selectedCell), true);
        setStatusMessage(selectedCell.locked ? '이동금지 잠금 해제' : '이동금지 잠금(🔒) 설정');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedCell, project, onChange]);

  const activeTeacherId = selectedCell?.teacherId || selectedUnassigned?.teacherId || selectedTeacherId;
  const activeClassId = selectedCell?.classId || selectedUnassigned?.classId || selectedClassId;
  const activeTeacher = teacherMap.get(activeTeacherId) || project.teachers[0] || null;
  const activeClass = classMap.get(activeClassId) || project.classes[0] || null;
  const partnerCell = hoveredEval?.partnerCell || null;
  const partnerTeacher = partnerCell ? teacherMap.get(partnerCell.teacherId) || null : null;

  const executeSlotAction = (
    day: number,
    period: number,
    clickedCell: ScheduleCell | undefined,
    rowOwnerMatch: boolean
  ) => {
    // 1. Placing unassigned item into matching teacher/class row
    if (selectedUnassigned && rowOwnerMatch) {
      const ev = moveEvals?.get(`${day}-${period}`);
      if (ev?.status === 'free') {
        const next = placeUnassignedUnitAt(project, selectedUnassigned, day, period);
        onChange(next, true);
        setStatusMessage(
          `배정 완료: ${classMap.get(selectedUnassigned.classId)?.name} ${subjectMap.get(selectedUnassigned.subjectId)?.shortName} → ${project.meta.days[day]}${period + 1}교시`
        );
        setSelectedUnassigned(null);
        setHoveredSlotKey(null);
      } else {
        setStatusMessage(ev?.reason || '해당 교시에 배정할 수 없습니다.');
      }
      return;
    }

    // 2. Moving / Swapping already selected cell within its active row (or clicking its linked partner)
    if (selectedCell) {
      if (clickedCell && clickedCell.id === selectedCell.id) {
        setSelectedCellId(null);
        setHoveredSlotKey(null);
        return;
      }
      if (rowOwnerMatch) {
        const ev = moveEvals?.get(`${day}-${period}`);
        if (ev && (ev.status === 'free' || ev.status === 'swap1' || ev.status === 'chain') && ev.steps) {
          const next = applyMoveSteps(project, ev.steps);
          onChange(next, true);
          setStatusMessage(
            `${ev.status === 'free' ? '이동' : ev.status === 'swap1' ? '맞교환' : '연쇄이동'} 완료: ${ev.steps[0]?.description}`
          );
          setSelectedCellId(null);
          setHoveredSlotKey(null);
          return;
        }
        if (ev?.status === 'blocked') {
          setStatusMessage(`이동 불가: ${ev.reason}`);
          return;
        }
      }
    }

    // 3. Otherwise select the clicked cell!
    if (clickedCell) {
      setSelectedCellId(clickedCell.id);
      setSelectedTeacherId(clickedCell.teacherId);
      setSelectedClassId(clickedCell.classId);
      setSelectedUnassigned(null);
      setHoveredSlotKey(null);
      const clsName = classMap.get(clickedCell.classId)?.name || clickedCell.classId;
      const subjName = subjectMap.get(clickedCell.subjectId)?.shortName || '';
      const tName = teacherMap.get(clickedCell.teacherId)?.name || '';
      const bundle = getLinkedBundle(project, clickedCell);
      setStatusMessage(
        `선택: ${clsName} ${subjName}(${tName})${bundle.length > 1 ? ` [동시수업 ${bundle.length}학급 연동]` : ''} — 초록(이동) · 파랑(맞교환) · 보라(연쇄이동) 칸을 클릭하거나 드래그하세요.`
      );
    } else {
      setSelectedCellId(null);
      setSelectedUnassigned(null);
    }
  };

  const openContextMenu = (
    e: React.MouseEvent,
    day: number,
    period: number,
    teacherId?: string,
    classId?: string,
    cell?: ScheduleCell
  ) => {
    e.preventDefault();
    setContextMenu({
      x: Math.min(e.clientX, window.innerWidth - 220),
      y: Math.min(e.clientY, window.innerHeight - 240),
      day,
      period,
      teacherId: cell?.teacherId || teacherId,
      classId: cell?.classId || classId,
      cell,
    });
  };

  const runSolver = async (keepExisting: boolean) => {
    setSelectedCellId(null);
    setSelectedUnassigned(null);
    setSolverProgress({
      running: true,
      phase: keepExisting ? '미배정 자동배정' : '전체 AI 자동배정',
      percent: 5,
      assigned: project.schedule.length,
      total: project.assignments.reduce((s, a) => s + a.hours, 0),
      logs: [keepExisting ? '기존 배정을 유지하고 미배정 시수만 채웁니다...' : 'AI 자동배정 시작...'],
    });
    const res = await runComciganAutoSolver(
      project,
      { ...DEFAULT_SOLVER_OPTIONS, keepExisting },
      (p) => setSolverProgress(p)
    );
    onChange(res.project, true);
    setSolverProgress({
      running: false,
      phase: '완료',
      percent: 100,
      assigned: res.assigned,
      total: res.total,
      logs: res.logs,
    });
    setStatusMessage(`배정 완료: ${res.assigned}/${res.total}시수 (미배정 ${res.total - res.assigned}시간)`);
  };

  const clearUnlocked = () => {
    if (!confirm('이동금지 잠금(🔒)되지 않은 수업을 모두 초기화하시겠습니까?')) return;
    onChange(
      {
        ...project,
        schedule: project.schedule.filter((c) => c.locked),
        updatedAt: new Date().toISOString(),
        version: project.version + 1,
      },
      true
    );
    setSelectedCellId(null);
    setStatusMessage('잠금되지 않은 배정을 초기화했습니다.');
  };

  const filteredTeachers = useMemo(() => {
    const q = searchQuery.trim();
    return project.teachers.filter((t) => {
      if (hideVirtual && t.isVirtual) return false;
      if (!q) return true;
      return t.name.includes(q);
    });
  }, [project.teachers, hideVirtual, searchQuery]);

  const filteredClasses = useMemo(() => {
    const q = searchQuery.trim();
    return project.classes.filter((c) => {
      if (gradeFilter !== 'all' && c.grade !== gradeFilter) return false;
      if (!q) return true;
      return c.name.includes(q) || c.homeroomTeacher.includes(q);
    });
  }, [project.classes, gradeFilter, searchQuery]);

  const getCandidateStyle = (
    d: number,
    p: number,
    isActiveRow: boolean,
    isForbidden: boolean,
    cell?: ScheduleCell
  ) => {
    const isSelected = Boolean(cell && selectedCell && cell.id === selectedCell.id);
    const isBundleSibling = Boolean(cell && selectedBundleIds.has(cell.id) && !isSelected);
    const isHoverAffected = Boolean(cell && hoverAffectedIds.has(cell.id) && !isSelected);

    if (isSelected) {
      return 'bg-indigo-600 text-white ring-2 ring-inset ring-indigo-900 shadow-inner font-bold';
    }
    if (isHoverAffected) {
      return 'bg-cyan-200 ring-2 ring-inset ring-cyan-600 animate-pulse';
    }
    if (isBundleSibling) {
      return 'bg-indigo-100 ring-2 ring-inset ring-indigo-500';
    }
    if (isActiveRow && moveEvals) {
      const ev = moveEvals.get(`${d}-${p}`);
      if (ev?.status === 'free') {
        return 'bg-emerald-100 hover:bg-emerald-200 ring-2 ring-inset ring-emerald-500 cursor-pointer';
      }
      if (ev?.status === 'swap1') {
        return 'bg-sky-100 hover:bg-sky-200 ring-2 ring-inset ring-sky-500 cursor-pointer';
      }
      if (ev?.status === 'chain') {
        return 'bg-violet-100 hover:bg-violet-200 ring-2 ring-inset ring-violet-500 cursor-pointer';
      }
      if (ev?.status === 'blocked') {
        return isForbidden ? 'bg-amber-200/80 opacity-65' : 'bg-slate-100/70 opacity-50';
      }
    }
    if (isForbidden) {
      return 'bg-amber-100/90 hover:bg-amber-200/80';
    }
    if (cell?.locked) {
      return 'bg-amber-50 ring-1 ring-inset ring-amber-400 hover:bg-amber-100';
    }
    return d % 2 === 1 ? 'bg-slate-50/40 hover:bg-indigo-50/50' : 'bg-white hover:bg-indigo-50/50';
  };

  // Helper to render a compact 5x7 mini-timetable (for linked class or partner teacher)
  const renderMiniGrid = (
    title: string,
    subtitle: string,
    kind: 'class' | 'teacher',
    ownerId: string,
    allowClickMove: boolean
  ) => {
    const ownerTeacher = kind === 'teacher' ? teacherMap.get(ownerId) : null;
    const ownerClass = kind === 'class' ? classMap.get(ownerId) : null;
    const isOwnerActive =
      (kind === 'teacher' && ownerId === activeTeacherId) ||
      (kind === 'class' && ownerId === activeClassId);

    return (
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden flex flex-col">
        <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-bold text-xs text-slate-800 truncate">{title}</span>
            <span className="text-[10px] text-slate-500 truncate">{subtitle}</span>
          </div>
          {kind === 'class' && (
            <select
              value={ownerId}
              onChange={(e) => setSelectedClassId(e.target.value)}
              className="text-[11px] px-1.5 py-0.5 border border-slate-300 rounded bg-white"
            >
              {project.classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.grade}학년 {c.name}
                </option>
              ))}
            </select>
          )}
        </div>
        <table className="w-full text-[10px] border-collapse table-fixed">
          <thead>
            <tr className="bg-slate-50/70 text-slate-500">
              <th className="py-1 border-b border-r border-slate-200 w-8">교시</th>
              {project.meta.days.map((d) => (
                <th key={d} className="py-1 border-b border-r border-slate-200 font-bold">
                  {d}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[0, 1, 2, 3, 4, 5, 6].map((p) => (
              <tr key={p}>
                <td className="py-1 text-center font-semibold bg-slate-50 border-b border-r border-slate-200 text-slate-500">
                  {p + 1}
                </td>
                {project.meta.days.map((_, d) => {
                  const maxP = ownerClass
                    ? getGradeMaxPeriod(project, ownerClass.grade, d)
                    : 7;
                  const out = p >= maxP;
                  const cells =
                    kind === 'class'
                      ? byClassSlot.get(`${ownerId}|${d}|${p}`) || []
                      : byTeacherSlot.get(`${ownerId}|${d}|${p}`) || [];
                  const primary = cells[0];
                  const isForb = Boolean(ownerTeacher?.forbiddenSlots.includes(`${d}-${p}`));
                  const ev = isOwnerActive ? moveEvals?.get(`${d}-${p}`) : undefined;
                  return (
                    <td
                      key={d}
                      onClick={() =>
                        !out &&
                        allowClickMove &&
                        executeSlotAction(d, p, primary, isOwnerActive)
                      }
                      onContextMenu={(e) =>
                        !out &&
                        openContextMenu(
                          e,
                          d,
                          p,
                          kind === 'teacher' ? ownerId : primary?.teacherId,
                          kind === 'class' ? ownerId : primary?.classId,
                          primary
                        )
                      }
                      onMouseEnter={() => isOwnerActive && setHoveredSlotKey(`${d}-${p}`)}
                      className={`h-8 px-0.5 text-center border-b border-r border-slate-200 leading-tight cursor-pointer ${
                        out
                          ? 'bg-slate-100 text-slate-300'
                          : getCandidateStyle(d, p, isOwnerActive, isForb, primary)
                      }`}
                      title={ev?.reason || ''}
                    >
                      {out ? (
                        '-'
                      ) : primary ? (
                        <div className="truncate">
                          <div className="font-bold truncate">
                            {kind === 'class'
                              ? subjectMap.get(primary.subjectId)?.shortName
                              : classMap.get(primary.classId)?.name}
                          </div>
                          <div
                            className={`text-[9px] truncate ${
                              selectedCell?.id === primary.id ? 'text-indigo-100' : 'text-slate-500'
                            }`}
                          >
                            {kind === 'class'
                              ? teacherMap.get(primary.teacherId)?.name
                              : subjectMap.get(primary.subjectId)?.shortName}
                          </div>
                        </div>
                      ) : isForb ? (
                        <span className="text-[9px] text-amber-700 font-bold">금지</span>
                      ) : ev?.status === 'free' ? (
                        <span className="text-[9px] text-emerald-700 font-bold">이동</span>
                      ) : null}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-2.5 h-full">
      {/* Top Comcigan Toolbar */}
      <div className="bg-white rounded-xl border border-slate-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 shadow-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Board Mode Switcher */}
          <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200">
            <button
              onClick={() => setBoardMode('comcigan')}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-bold transition ${
                boardMode === 'comcigan'
                  ? 'bg-blue-700 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ArrowRightLeft className="w-3.5 h-3.5" /> 원 컴시간 배정이동
            </button>
            <button
              onClick={() => setBoardMode('teachers')}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-bold transition ${
                boardMode === 'teachers'
                  ? 'bg-indigo-600 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5" /> 전 교사 주간판
            </button>
            <button
              onClick={() => setBoardMode('classes')}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-bold transition ${
                boardMode === 'classes'
                  ? 'bg-indigo-600 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Grid3X3 className="w-3.5 h-3.5" /> 전 학급 전체판
            </button>
            <button
              onClick={() => setBoardMode('focus')}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-bold transition ${
                boardMode === 'focus'
                  ? 'bg-indigo-600 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" /> 집중 비교
            </button>
          </div>

          <div className="h-5 w-px bg-slate-200 mx-0.5" />

          {/* AI Auto-assign Actions */}
          <button
            onClick={() => runSolver(false)}
            disabled={solverProgress?.running}
            className="flex items-center gap-1 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-300 text-white text-xs font-bold rounded-lg shadow-2xs"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {solverProgress?.running ? 'AI 배정 중...' : 'AI 자동배정'}
          </button>
          <button
            onClick={() => runSolver(true)}
            disabled={solverProgress?.running || unassignedUnits.length === 0}
            className="flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-bold rounded-lg"
            title="현재 배정된 수업은 유지하고 미배정 시수만 자동으로 채웁니다"
          >
            <Wand2 className="w-3.5 h-3.5" /> 미배정만 채우기 ({unassignedUnits.reduce((s, u) => s + u.remainingHours, 0)})
          </button>
          <button
            onClick={clearUnlocked}
            className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-lg"
          >
            <RotateCcw className="w-3.5 h-3.5" /> 초기화
          </button>
        </div>

        {/* Search + Filter + Legend */}
        <div className="flex flex-wrap items-center gap-2">
          {boardMode === 'classes' && (
            <div className="flex items-center bg-slate-100 rounded-lg p-0.5 text-[11px]">
              {(['all', 1, 2, 3] as const).map((g) => (
                <button
                  key={String(g)}
                  onClick={() => setGradeFilter(g)}
                  className={`px-2 py-1 rounded font-semibold ${
                    gradeFilter === g ? 'bg-white text-indigo-700 shadow-2xs' : 'text-slate-600'
                  }`}
                >
                  {g === 'all' ? '전체' : `${g}학년`}
                </button>
              ))}
            </div>
          )}

          {boardMode === 'teachers' && (
            <label className="flex items-center gap-1 text-[11px] text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={hideVirtual}
                onChange={(e) => setHideVirtual(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600"
              />
              가상 숨김
            </label>
          )}

          <div className="relative w-40">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={boardMode === 'classes' ? '학급·담임 검색...' : '교사 검색...'}
              className="w-full pl-8 pr-2 py-1 text-xs border border-slate-300 rounded-lg"
            />
          </div>

          <div className="hidden xl:flex items-center gap-2 text-[11px] text-slate-600 pl-1">
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-400 inline-block" /> 이동
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-sm bg-sky-400 inline-block" /> 맞교환
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-sm bg-violet-400 inline-block" /> 연쇄
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-sm bg-amber-300 inline-block" /> 금지/잠금
            </span>
          </div>
        </div>
      </div>

      {/* Original Comcigan 6-Panel Move Workspace (Default!) */}
      {boardMode === 'comcigan' ? (
        <ComciganMoveWorkspace
          project={project}
          onChange={onChange}
          focusTeacherId={focusTeacherId}
          focusClassId={focusClassId}
        />
      ) : (
        <>
      {/* Live Comcigan Guide / Move Preview Strip */}
      <div className="bg-slate-900 text-slate-100 rounded-xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs shadow-xs">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <ArrowRightLeft className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="truncate font-medium">
            {hoveredEval?.reason ? (
              <>
                <span
                  className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold mr-1.5 ${
                    hoveredEval.status === 'free'
                      ? 'bg-emerald-500 text-white'
                      : hoveredEval.status === 'swap1'
                      ? 'bg-sky-500 text-white'
                      : hoveredEval.status === 'chain'
                      ? 'bg-violet-500 text-white'
                      : 'bg-rose-500 text-white'
                  }`}
                >
                  {hoveredEval.status === 'free'
                    ? '직접이동'
                    : hoveredEval.status === 'swap1'
                    ? '1:1 맞교환'
                    : hoveredEval.status === 'chain'
                    ? '연쇄이동'
                    : '이동불가'}
                </span>
                {hoveredEval.reason}
                {hoveredEval.warnings && hoveredEval.warnings.length > 0 && (
                  <span className="ml-2 text-amber-300 inline-flex items-center gap-0.5">
                    <AlertTriangle className="w-3 h-3" /> {hoveredEval.warnings[0]}
                  </span>
                )}
              </>
            ) : (
              statusMessage ||
              '좌클릭 또는 드래그로 수업을 바로 이동·맞교환하세요. 셀 우클릭 시 잠금(🔒)·배정금지(노란색)·삭제 메뉴가 열립니다.'
            )}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {selectedCell && (
            <>
              <button
                onClick={() => onChange(toggleCellBundleLock(project, selectedCell), true)}
                className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px]"
                title="단축키: L"
              >
                {selectedCell.locked ? <Unlock className="w-3 h-3 text-amber-400" /> : <Lock className="w-3 h-3 text-amber-400" />}
                {selectedCell.locked ? '잠금해제' : '잠금(L)'}
              </button>
              <button
                onClick={() => {
                  onChange(removeCellBundle(project, selectedCell), true);
                  setSelectedCellId(null);
                }}
                className="flex items-center gap-1 px-2 py-1 rounded bg-rose-900/60 hover:bg-rose-800 border border-rose-700 text-[11px]"
                title="단축키: Delete"
              >
                <Trash2 className="w-3 h-3" /> 빼기(Del)
              </button>
              <button
                onClick={() => {
                  setSelectedCellId(null);
                  setHoveredSlotKey(null);
                }}
                className="px-2 py-1 rounded bg-slate-700 hover:bg-slate-600 text-[11px]"
              >
                취소(Esc)
              </button>
            </>
          )}
          <button
            onClick={() => setDockOpen((v) => !v)}
            className="flex items-center gap-1 px-2 py-1 rounded bg-indigo-600/80 hover:bg-indigo-600 text-[11px] font-semibold"
          >
            {dockOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
            하단 연동판
          </button>
        </div>
      </div>

      {/* Main Interactive Editing Board */}
      {boardMode === 'teachers' && (
        <div
          className={`bg-white rounded-xl border border-slate-200 shadow-xs overflow-auto ${
            dockOpen ? 'h-[430px]' : 'h-[690px]'
          }`}
        >
          <table className="w-full text-[11px] border-collapse">
            <thead className="sticky top-0 z-20 bg-slate-100 text-slate-700 select-none">
              <tr>
                <th
                  rowSpan={2}
                  className="sticky left-0 z-30 bg-slate-200 border-b border-r border-slate-300 px-2 py-1.5 min-w-[96px] text-center"
                >
                  교사 (배정/총)
                </th>
                {project.meta.days.map((dName, dIdx) => (
                  <th
                    key={dName}
                    colSpan={getMaxPeriodsForDay(project, dIdx)}
                    className={`border-b border-r border-slate-300 py-1 font-extrabold ${
                      dIdx % 2 === 0 ? 'bg-slate-100' : 'bg-indigo-50/80'
                    }`}
                  >
                    {dName}요일
                  </th>
                ))}
              </tr>
              <tr>
                {slotCols.map((sc, i) => (
                  <th
                    key={i}
                    className={`border-b border-r border-slate-300 py-0.5 min-w-[46px] font-semibold text-[10px] ${
                      sc.day % 2 === 0 ? 'bg-slate-50' : 'bg-indigo-50/40'
                    }`}
                  >
                    {sc.period + 1}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredTeachers.map((teacher) => {
                const isActiveRow =
                  (selectedCell && selectedCell.teacherId === teacher.id) ||
                  (selectedUnassigned && selectedUnassigned.teacherId === teacher.id);
                const isPartnerRow = partnerTeacher?.id === teacher.id && !isActiveRow;
                const req = teacherStats.req.get(teacher.id) || 0;
                const placed = teacherStats.placed.get(teacher.id) || 0;
                const complete = req > 0 && placed >= req;

                return (
                  <tr
                    key={teacher.id}
                    ref={(el) => {
                      rowRefs.current[`T_${teacher.id}`] = el;
                    }}
                    className={
                      isActiveRow
                        ? 'bg-indigo-50/50'
                        : isPartnerRow
                        ? 'bg-cyan-50/60'
                        : ''
                    }
                  >
                    <td
                      onClick={() => {
                        setSelectedTeacherId(teacher.id);
                        setSelectedCellId(null);
                      }}
                      className={`sticky left-0 z-10 border-b border-r border-slate-300 px-2 py-1 cursor-pointer whitespace-nowrap transition ${
                        isActiveRow
                          ? 'bg-indigo-600 text-white font-bold'
                          : isPartnerRow
                          ? 'bg-cyan-600 text-white font-bold'
                          : 'bg-slate-50 hover:bg-indigo-50 text-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate max-w-[58px] font-bold">{teacher.name}</span>
                        <span
                          className={`text-[9px] px-1 rounded font-bold ${
                            isActiveRow || isPartnerRow
                              ? 'bg-white/20 text-white'
                              : complete
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {placed}/{req}
                        </span>
                      </div>
                    </td>

                    {slotCols.map((sc, i) => {
                      const cells = byTeacherSlot.get(`${teacher.id}|${sc.day}|${sc.period}`) || [];
                      const primary = cells[0];
                      const isForb = teacher.forbiddenSlots.includes(`${sc.day}-${sc.period}`);
                      const ev = isActiveRow ? moveEvals?.get(`${sc.day}-${sc.period}`) : undefined;
                      const isSim = primary && Boolean(assignMap.get(primary.assignmentId)?.simultaneousGroupId);
                      const hasWarn = Boolean(ev?.warnings && ev.warnings.length > 0);

                      return (
                        <td
                          key={i}
                          draggable={Boolean(primary)}
                          onDragStart={() => {
                            if (primary) {
                              setSelectedCellId(primary.id);
                              setSelectedTeacherId(primary.teacherId);
                              setSelectedClassId(primary.classId);
                              setSelectedUnassigned(null);
                            }
                          }}
                          onDragOver={(e) => {
                            if (isActiveRow && ev && ev.status !== 'blocked' && ev.status !== 'current') {
                              e.preventDefault();
                              setHoveredSlotKey(`${sc.day}-${sc.period}`);
                            }
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            if (isActiveRow) {
                              executeSlotAction(sc.day, sc.period, primary, true);
                            }
                          }}
                          onClick={() => executeSlotAction(sc.day, sc.period, primary, Boolean(isActiveRow))}
                          onContextMenu={(e) =>
                            openContextMenu(e, sc.day, sc.period, teacher.id, primary?.classId, primary)
                          }
                          onMouseEnter={() => {
                            if (isActiveRow) setHoveredSlotKey(`${sc.day}-${sc.period}`);
                          }}
                          className={`timetable-cell border-b border-r border-slate-200 px-0.5 py-0.5 text-center leading-tight h-10 relative select-none cursor-pointer ${getCandidateStyle(
                            sc.day,
                            sc.period,
                            Boolean(isActiveRow),
                            isForb,
                            primary
                          )}`}
                        >
                          {hasWarn && isActiveRow && (
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-amber-500 absolute top-0.5 right-0.5"
                              title={ev?.warnings?.join(', ')}
                            />
                          )}
                          {primary ? (
                            <div className="flex flex-col items-center justify-center">
                              <div className="flex items-center gap-0.5 font-extrabold text-[10px]">
                                {primary.locked && <Lock className="w-2.5 h-2.5 text-amber-500 shrink-0" />}
                                {isSim && (
                                  <Layers
                                    className={`w-2.5 h-2.5 shrink-0 ${
                                      selectedCell?.id === primary.id ? 'text-indigo-200' : 'text-indigo-500'
                                    }`}
                                  />
                                )}
                                <span className="truncate max-w-[40px]">
                                  {classMap.get(primary.classId)?.name || primary.classId}
                                </span>
                              </div>
                              <div
                                className={`text-[9px] truncate max-w-[44px] ${
                                  selectedCell?.id === primary.id
                                    ? 'text-indigo-100'
                                    : 'text-indigo-700 font-medium'
                                }`}
                              >
                                {subjectMap.get(primary.subjectId)?.shortName}
                              </div>
                            </div>
                          ) : isForb ? (
                            <span className="text-[9px] text-amber-700 font-bold">금지</span>
                          ) : ev?.status === 'free' ? (
                            <span className="text-[9px] text-emerald-800 font-extrabold">이동</span>
                          ) : null}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {boardMode === 'classes' && (
        <div
          className={`bg-white rounded-xl border border-slate-200 shadow-xs overflow-auto ${
            dockOpen ? 'h-[430px]' : 'h-[690px]'
          }`}
        >
          <table className="w-full text-[11px] border-collapse">
            <thead className="sticky top-0 z-20 bg-slate-100 text-slate-700 select-none">
              <tr>
                <th
                  rowSpan={2}
                  className="sticky left-0 z-30 bg-slate-200 border-b border-r border-slate-300 px-2 py-1.5 min-w-[76px]"
                >
                  학급
                </th>
                {project.meta.days.map((dName, dIdx) => (
                  <th
                    key={dName}
                    colSpan={getMaxPeriodsForDay(project, dIdx)}
                    className={`border-b border-r border-slate-300 py-1 font-extrabold ${
                      dIdx % 2 === 0 ? 'bg-slate-100' : 'bg-indigo-50/80'
                    }`}
                  >
                    {dName}요일
                  </th>
                ))}
              </tr>
              <tr>
                {slotCols.map((sc, i) => (
                  <th
                    key={i}
                    className={`border-b border-r border-slate-300 py-0.5 min-w-[48px] font-semibold text-[10px] ${
                      sc.day % 2 === 0 ? 'bg-slate-50' : 'bg-indigo-50/40'
                    }`}
                  >
                    {sc.period + 1}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredClasses.map((cls) => {
                const isActiveRow =
                  (selectedCell && selectedCell.classId === cls.id) ||
                  (selectedUnassigned && selectedUnassigned.classId === cls.id);

                return (
                  <tr
                    key={cls.id}
                    ref={(el) => {
                      rowRefs.current[`C_${cls.id}`] = el;
                    }}
                    className={isActiveRow ? 'bg-indigo-50/50' : ''}
                  >
                    <td
                      onClick={() => {
                        setSelectedClassId(cls.id);
                        setSelectedCellId(null);
                      }}
                      className={`sticky left-0 z-10 border-b border-r border-slate-300 px-2 py-1 text-center cursor-pointer whitespace-nowrap ${
                        isActiveRow
                          ? 'bg-indigo-600 text-white font-bold'
                          : 'bg-slate-50 hover:bg-indigo-50 text-slate-800 font-bold'
                      }`}
                    >
                      <div>{cls.name}</div>
                      {cls.homeroomTeacher && (
                        <div
                          className={`text-[9px] font-normal ${
                            isActiveRow ? 'text-indigo-200' : 'text-slate-400'
                          }`}
                        >
                          {cls.homeroomTeacher}
                        </div>
                      )}
                    </td>

                    {slotCols.map((sc, i) => {
                      const maxP = getGradeMaxPeriod(project, cls.grade, sc.day);
                      const out = sc.period >= maxP;
                      const cells = byClassSlot.get(`${cls.id}|${sc.day}|${sc.period}`) || [];
                      const primary = cells[0];
                      const ev = isActiveRow ? moveEvals?.get(`${sc.day}-${sc.period}`) : undefined;

                      return (
                        <td
                          key={i}
                          draggable={Boolean(primary)}
                          onDragStart={() => {
                            if (primary) {
                              setSelectedCellId(primary.id);
                              setSelectedTeacherId(primary.teacherId);
                              setSelectedClassId(primary.classId);
                              setSelectedUnassigned(null);
                            }
                          }}
                          onDragOver={(e) => {
                            if (!out && isActiveRow && ev && ev.status !== 'blocked' && ev.status !== 'current') {
                              e.preventDefault();
                              setHoveredSlotKey(`${sc.day}-${sc.period}`);
                            }
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            if (!out && isActiveRow) executeSlotAction(sc.day, sc.period, primary, true);
                          }}
                          onClick={() => !out && executeSlotAction(sc.day, sc.period, primary, Boolean(isActiveRow))}
                          onContextMenu={(e) =>
                            !out && openContextMenu(e, sc.day, sc.period, primary?.teacherId, cls.id, primary)
                          }
                          onMouseEnter={() => {
                            if (isActiveRow) setHoveredSlotKey(`${sc.day}-${sc.period}`);
                          }}
                          className={`timetable-cell border-b border-r border-slate-200 px-0.5 py-0.5 text-center leading-tight h-10 select-none ${
                            out
                              ? 'bg-slate-100 text-slate-300'
                              : `cursor-pointer ${getCandidateStyle(
                                  sc.day,
                                  sc.period,
                                  Boolean(isActiveRow),
                                  false,
                                  primary
                                )}`
                          }`}
                        >
                          {out ? (
                            '-'
                          ) : primary ? (
                            <div className="flex flex-col items-center justify-center">
                              <div className="font-bold text-[10px] truncate max-w-[46px]">
                                {primary.locked && '🔒'}
                                {subjectMap.get(primary.subjectId)?.shortName}
                              </div>
                              <div
                                className={`text-[9px] truncate max-w-[46px] ${
                                  selectedCell?.id === primary.id ? 'text-indigo-100' : 'text-slate-500'
                                }`}
                              >
                                {teacherMap.get(primary.teacherId)?.name}
                              </div>
                            </div>
                          ) : ev?.status === 'free' ? (
                            <span className="text-[9px] text-emerald-800 font-extrabold">이동</span>
                          ) : null}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {boardMode === 'focus' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {activeTeacher &&
            renderMiniGrid(
              `${activeTeacher.name} 교사 시간표`,
              `${teacherStats.placed.get(activeTeacher.id) || 0}/${teacherStats.req.get(activeTeacher.id) || 0}시수`,
              'teacher',
              activeTeacher.id,
              true
            )}
          {activeClass &&
            renderMiniGrid(
              `${activeClass.name} 학급 시간표`,
              activeClass.homeroomTeacher ? `담임 ${activeClass.homeroomTeacher}` : '',
              'class',
              activeClass.id,
              true
            )}
        </div>
      )}

      {/* Bottom Synchronized Dock (Class Mini-Grid + Swap Partner Preview + Unassigned Tray) */}
      {dockOpen && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          {/* 1. Linked Class Timetable */}
          <div className="lg:col-span-4">
            {activeClass &&
              renderMiniGrid(
                `연동 학급: ${activeClass.name}`,
                activeClass.homeroomTeacher ? `담임 ${activeClass.homeroomTeacher}` : '',
                'class',
                activeClass.id,
                true
              )}
          </div>

          {/* 2. Swap Partner Teacher OR Active Teacher 5x7 */}
          <div className="lg:col-span-4">
            {partnerTeacher ? (
              renderMiniGrid(
                `맞교환 상대 교사: ${partnerTeacher.name}`,
                hoveredEval?.status === 'swap1' ? '1:1 맞교환 미리보기' : '연쇄이동 대상 교사',
                'teacher',
                partnerTeacher.id,
                false
              )
            ) : activeTeacher ? (
              renderMiniGrid(
                `선택 교사: ${activeTeacher.name}`,
                `${teacherStats.placed.get(activeTeacher.id) || 0}/${teacherStats.req.get(activeTeacher.id) || 0}시수`,
                'teacher',
                activeTeacher.id,
                true
              )
            ) : null}
          </div>

          {/* 3. Unassigned Tray + AI Progress */}
          <div className="lg:col-span-4 bg-white rounded-xl border border-slate-200 overflow-hidden flex flex-col max-h-[268px]">
            <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <span className="font-bold text-xs text-slate-800">
                미배정 시수 ({unassignedUnits.reduce((s, u) => s + u.remainingHours, 0)}시간)
              </span>
              <span className="text-[10px] text-slate-500">클릭 후 초록 칸에 배정</span>
            </div>

            {solverProgress && (
              <div className="px-3 py-1.5 bg-slate-900 text-slate-100 text-[10px] border-b border-slate-700">
                <div className="flex justify-between font-bold text-indigo-300">
                  <span>AI 엔진: {solverProgress.phase}</span>
                  <span>{solverProgress.percent}%</span>
                </div>
                <div className="truncate text-slate-300 mt-0.5">
                  {solverProgress.logs[solverProgress.logs.length - 1]}
                </div>
              </div>
            )}

            <div className="flex-1 overflow-auto p-1.5 space-y-1">
              {unassignedUnits.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center py-8 text-emerald-700">
                  <CheckCircle2 className="w-6 h-6 text-emerald-500 mb-1" />
                  <span className="text-xs font-bold">미배정 0시간 — 전체 배정 완료!</span>
                </div>
              ) : (
                unassignedUnits.slice(0, 80).map((u) => {
                  const active = selectedUnassigned?.assignmentId === u.assignmentId;
                  return (
                    <button
                      key={u.assignmentId}
                      onClick={() => {
                        const next = active ? null : u;
                        setSelectedUnassigned(next);
                        setSelectedCellId(null);
                        setHoveredSlotKey(null);
                        if (next) {
                          setSelectedTeacherId(next.teacherId);
                          setSelectedClassId(next.classId);
                          rowRefs.current[`T_${next.teacherId}`]?.scrollIntoView({
                            behavior: 'smooth',
                            block: 'center',
                          });
                          rowRefs.current[`C_${next.classId}`]?.scrollIntoView({
                            behavior: 'smooth',
                            block: 'center',
                          });
                          setStatusMessage(
                            `미배정 선택: ${teacherMap.get(next.teacherId)?.name} · ${classMap.get(next.classId)?.name} ${subjectMap.get(next.subjectId)?.shortName} — 초록색 [이동] 칸을 클릭하면 배정됩니다.`
                          );
                        }
                      }}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs border transition ${
                        active
                          ? 'bg-indigo-600 text-white border-indigo-600 font-bold'
                          : 'bg-white hover:bg-indigo-50/50 border-slate-200 text-slate-700'
                      }`}
                    >
                      <span className="truncate">
                        <strong>{teacherMap.get(u.teacherId)?.name}</strong> ·{' '}
                        {classMap.get(u.classId)?.name}
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        <span className={active ? 'text-indigo-100' : 'text-indigo-700 font-semibold'}>
                          {subjectMap.get(u.subjectId)?.shortName}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-bold text-[10px]">
                          -{u.remainingHours}h
                        </span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Comcigan Right-Click Context Menu */}
      {contextMenu && (
        <div
          style={{ left: contextMenu.x, top: contextMenu.y }}
          className="fixed z-50 w-52 bg-white rounded-xl shadow-2xl border border-slate-200 py-1.5 text-xs text-slate-800"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-3 py-1.5 border-b border-slate-100 text-[11px] font-bold text-slate-500">
            {project.meta.days[contextMenu.day]}요일 {contextMenu.period + 1}교시 메뉴
          </div>

          {contextMenu.cell && (
            <>
              <button
                onClick={() => {
                  onChange(toggleCellBundleLock(project, contextMenu.cell!), true);
                  setStatusMessage(
                    contextMenu.cell!.locked ? '이동금지 잠금을 해제했습니다.' : '이동금지 잠금(🔒)을 설정했습니다.'
                  );
                  setContextMenu(null);
                }}
                className="w-full px-3 py-2 text-left hover:bg-indigo-50 flex items-center gap-2 font-medium"
              >
                {contextMenu.cell.locked ? (
                  <Unlock className="w-3.5 h-3.5 text-amber-600" />
                ) : (
                  <Lock className="w-3.5 h-3.5 text-amber-600" />
                )}
                {contextMenu.cell.locked ? '이동금지 잠금 해제' : '이동금지 잠금 (🔒)'}
              </button>

              <button
                onClick={() => {
                  onChange(removeCellBundle(project, contextMenu.cell!), true);
                  if (selectedCellId === contextMenu.cell!.id) setSelectedCellId(null);
                  setStatusMessage('해당 수업을 미배정으로 뺐습니다.');
                  setContextMenu(null);
                }}
                className="w-full px-3 py-2 text-left hover:bg-rose-50 text-rose-700 flex items-center gap-2 font-medium"
              >
                <Trash2 className="w-3.5 h-3.5" /> 미배정으로 빼기 (교시 삭제)
              </button>
            </>
          )}

          {contextMenu.teacherId && (
            <button
              onClick={() => {
                onChange(
                  toggleTeacherForbiddenSlot(
                    project,
                    contextMenu.teacherId!,
                    contextMenu.day,
                    contextMenu.period
                  ),
                  true
                );
                setStatusMessage(
                  `${teacherMap.get(contextMenu.teacherId!)?.name} 교사 ${project.meta.days[contextMenu.day]}${contextMenu.period + 1}교시 배정금지 토글`
                );
                setContextMenu(null);
              }}
              className="w-full px-3 py-2 text-left hover:bg-amber-50 text-amber-900 flex items-center gap-2 font-medium"
            >
              <Ban className="w-3.5 h-3.5 text-amber-600" />
              {teacherMap
                .get(contextMenu.teacherId)
                ?.forbiddenSlots.includes(`${contextMenu.day}-${contextMenu.period}`)
                ? '이 교시 배정금지 해제'
                : '이 교시 배정금지 지정 (노랑)'}
            </button>
          )}

          {contextMenu.classId && (
            <button
              onClick={() => {
                setSelectedClassId(contextMenu.classId!);
                setDockOpen(true);
                setContextMenu(null);
              }}
              className="w-full px-3 py-2 text-left hover:bg-slate-50 flex items-center gap-2"
            >
              <Grid3X3 className="w-3.5 h-3.5 text-indigo-600" />
              하단에 {classMap.get(contextMenu.classId)?.name} 학급시간표 열기
            </button>
          )}
        </div>
      )}
        </>
      )}
    </div>
  );
};
