import type { TimetableProject, ScheduleCell } from '../types/timetable';
import { getGradeMaxPeriod } from './diagnostics';
import { getLinkedBundle } from './moveEngine';

/**
 * Exact Comcigan `배정교시 이동하기` Kempe-Chain Alternating-Path Engine
 *
 * Mirrors `02_BIN0002.png` & `01_BIN0001.png`:
 * Given source slot A = (fromDay, fromPeriod) and target slot B = (toDay, toPeriod),
 * computes the exact alternating chain of teachers/classes swapping between slot A and slot B,
 * evaluates every per-teacher issue (`중복`, `학년`, `주5일`, `연속3`, `점심`, `특별`, `금지`),
 * and supports both:
 *   1. `연쇄 이동 실행` (swap entire Kempe chain between A and B)
 *   2. `대상교시 삭제 후 이동` (move selected cell(s) A->B and remove blocking cell(s) at B into unassigned)
 */

export interface ChainTeacherIssueRow {
  teacherId: string;
  teacherNo: number;
  teacherName: string;
  fromSlotLabel: string; // e.g. '104국어A'
  toSlotLabel: string; // e.g. '104수학B'
  duplicateDay: boolean; // 중복 (같은 요일 동일 학급 2회 이상)
  gradeExceeded: boolean; // 학년 (최대 교시 초과)
  over5Hours: boolean; // 주5일 (하루 5시간 초과)
  consecutiveCount: number; // 연속 3 or 4시간
  lunchBridgeCount: number; // 점심 전후 연속
  specialRoomConflict: boolean; // 특별실 중복
  forbiddenOrLocked: string; // 금지 / 이동금지 사유
  hasHardBlock: boolean;
  hasAnyProblem: boolean;
  duplicateSlotKeysAfter: string[]; // 'day-period' cells that become pink (분홍색 중복)
}

export interface KempeChainPlan {
  fromDay: number;
  fromPeriod: number;
  toDay: number;
  toPeriod: number;
  movingToB: ScheduleCell[]; // currently at A, moving to B
  movingToA: ScheduleCell[]; // currently at B, moving to A
  involvedTeacherIds: string[]; // ordered columns for the ③번 연쇄이동 비교표
  teacherRows: ChainTeacherIssueRow[];
  hasHardBlock: boolean;
  hasSoftProblems: boolean;
  canChainExecute: boolean;
  blockingAtB: ScheduleCell[]; // cells directly blocking selected cell at B (for '대상교시 삭제 후 이동')
  summary: string;
}

export function computeKempeChainMove(
  project: TimetableProject,
  selectedCell: ScheduleCell,
  toDay: number,
  toPeriod: number
): KempeChainPlan {
  const fromDay = selectedCell.day;
  const fromPeriod = selectedCell.period;

  const teacherMap = new Map(project.teachers.map((t) => [t.id, t]));
  const teacherIdxMap = new Map(project.teachers.map((t, i) => [t.id, i + 1]));
  const classMap = new Map(project.classes.map((c) => [c.id, c]));
  const subjectMap = new Map(project.subjects.map((s) => [s.id, s]));
  const assignMap = new Map(project.assignments.map((a) => [a.id, a]));
  const roomMap = new Map(project.specialRooms.map((r) => [r.id, r]));
  const lunchAfter = project.meta.lunchAfterPeriod || 4;

  const cellsAtA = project.schedule.filter((c) => c.day === fromDay && c.period === fromPeriod);
  const cellsAtB = project.schedule.filter((c) => c.day === toDay && c.period === toPeriod);

  const setA = new Map<string, ScheduleCell>();
  const setB = new Map<string, ScheduleCell>();

  // Seed with selectedCell and its simultaneous bundle at A
  const initialBundle = getLinkedBundle(project, selectedCell);
  initialBundle.forEach((c) => setA.set(c.id, c));

  // Direct blockers at B (for option 2: '대상교시 삭제 후 이동')
  const directBlockersAtB = new Map<string, ScheduleCell>();
  const seedTeachers = new Set(initialBundle.map((c) => c.teacherId));
  const seedClasses = new Set(initialBundle.map((c) => c.classId));
  for (const cb of cellsAtB) {
    const t = teacherMap.get(cb.teacherId);
    if ((!t?.isVirtual && seedTeachers.has(cb.teacherId)) || seedClasses.has(cb.classId)) {
      getLinkedBundle(project, cb).forEach((x) => directBlockersAtB.set(x.id, x));
    }
  }

  // BFS fixed-point Kempe Chain closure between slot A and slot B
  let changed = true;
  let guard = 0;
  while (changed && guard < 40) {
    changed = false;
    guard++;

    // Expand A -> B conflicts
    const aTeachers = new Set<string>();
    const aClasses = new Set<string>();
    const aRooms = new Map<string, number>();
    setA.forEach((c) => {
      const t = teacherMap.get(c.teacherId);
      if (!t?.isVirtual) aTeachers.add(c.teacherId);
      aClasses.add(c.classId);
      const rid = assignMap.get(c.assignmentId)?.specialRoomId;
      if (rid) aRooms.set(rid, (aRooms.get(rid) || 0) + 1);
    });

    for (const cb of cellsAtB) {
      if (setB.has(cb.id)) continue;
      const t = teacherMap.get(cb.teacherId);
      const rid = assignMap.get(cb.assignmentId)?.specialRoomId;
      const teacherHit = !t?.isVirtual && aTeachers.has(cb.teacherId);
      const classHit = aClasses.has(cb.classId);
      const roomHit = Boolean(rid && aRooms.has(rid));
      if (teacherHit || classHit || roomHit) {
        const bundle = getLinkedBundle(project, cb);
        bundle.forEach((b) => {
          if (!setB.has(b.id)) {
            setB.set(b.id, b);
            changed = true;
          }
        });
      }
    }

    // Expand B -> A conflicts
    const bTeachers = new Set<string>();
    const bClasses = new Set<string>();
    const bRooms = new Map<string, number>();
    setB.forEach((c) => {
      const t = teacherMap.get(c.teacherId);
      if (!t?.isVirtual) bTeachers.add(c.teacherId);
      bClasses.add(c.classId);
      const rid = assignMap.get(c.assignmentId)?.specialRoomId;
      if (rid) bRooms.set(rid, (bRooms.get(rid) || 0) + 1);
    });

    for (const ca of cellsAtA) {
      if (setA.has(ca.id)) continue;
      const t = teacherMap.get(ca.teacherId);
      const rid = assignMap.get(ca.assignmentId)?.specialRoomId;
      const teacherHit = !t?.isVirtual && bTeachers.has(ca.teacherId);
      const classHit = bClasses.has(ca.classId);
      const roomHit = Boolean(rid && bRooms.has(rid));
      if (teacherHit || classHit || roomHit) {
        const bundle = getLinkedBundle(project, ca);
        bundle.forEach((a) => {
          if (!setA.has(a.id)) {
            setA.set(a.id, a);
            changed = true;
          }
        });
      }
    }
  }

  const movingToB = Array.from(setA.values());
  const movingToA = Array.from(setB.values());

  // Order involved teachers starting with selectedCell.teacherId
  const involvedSet = new Set<string>();
  const involvedTeacherIds: string[] = [];
  const addTid = (tid: string) => {
    const t = teacherMap.get(tid);
    if (t?.isVirtual) return;
    if (!involvedSet.has(tid)) {
      involvedSet.add(tid);
      involvedTeacherIds.push(tid);
    }
  };
  addTid(selectedCell.teacherId);
  movingToB.forEach((c) => addTid(c.teacherId));
  movingToA.forEach((c) => addTid(c.teacherId));

  // Build simulated post-move schedule to accurately check all issues!
  const movedAIds = new Set(movingToB.map((c) => c.id));
  const movedBIds = new Set(movingToA.map((c) => c.id));
  const simSchedule: ScheduleCell[] = project.schedule.map((c) => {
    if (movedAIds.has(c.id)) return { ...c, day: toDay, period: toPeriod };
    if (movedBIds.has(c.id)) return { ...c, day: fromDay, period: fromPeriod };
    return c;
  });

  const formatCell = (c?: ScheduleCell) => {
    if (!c) return '';
    return `${classMap.get(c.classId)?.name || c.classId}${subjectMap.get(c.subjectId)?.shortName || ''}`;
  };

  // Evaluate special room occupancy in simulated schedule at A and B
  const roomOverflowAt = (day: number, period: number, rid: string): boolean => {
    const cap = roomMap.get(rid)?.capacity || 1;
    const cnt = simSchedule.filter(
      (c) =>
        c.day === day &&
        c.period === period &&
        assignMap.get(c.assignmentId)?.specialRoomId === rid
    ).length;
    return cnt > cap;
  };

  const teacherRows: ChainTeacherIssueRow[] = [];
  let hasHardBlock = false;
  let hasSoftProblems = false;

  for (const tid of involvedTeacherIds) {
    const t = teacherMap.get(tid);
    if (!t) continue;
    const cellFrom = movingToB.find((c) => c.teacherId === tid);
    const cellTo = movingToA.find((c) => c.teacherId === tid);

    let forbiddenOrLocked = '';
    let gradeExceeded = false;
    let specialRoomConflict = false;

    if (cellFrom) {
      if (cellFrom.locked) forbiddenOrLocked = '이동금지(🔒)';
      const cls = classMap.get(cellFrom.classId);
      if (toPeriod >= getGradeMaxPeriod(project, cls?.grade || 1, toDay)) {
        gradeExceeded = true;
      }
      if (t.forbiddenSlots.includes(`${toDay}-${toPeriod}`)) {
        forbiddenOrLocked = forbiddenOrLocked
          ? `${forbiddenOrLocked}, 배정금지`
          : `${project.meta.days[toDay]}${toPeriod + 1} 배정금지`;
      }
      const rid = assignMap.get(cellFrom.assignmentId)?.specialRoomId;
      if (rid && roomOverflowAt(toDay, toPeriod, rid)) specialRoomConflict = true;
    }

    if (cellTo) {
      if (cellTo.locked) {
        forbiddenOrLocked = forbiddenOrLocked ? `${forbiddenOrLocked}, 이동금지(🔒)` : '이동금지(🔒)';
      }
      const cls = classMap.get(cellTo.classId);
      if (fromPeriod >= getGradeMaxPeriod(project, cls?.grade || 1, fromDay)) {
        gradeExceeded = true;
      }
      if (t.forbiddenSlots.includes(`${fromDay}-${fromPeriod}`)) {
        forbiddenOrLocked = forbiddenOrLocked
          ? `${forbiddenOrLocked}, 배정금지`
          : `${project.meta.days[fromDay]}${fromPeriod + 1} 배정금지`;
      }
      const rid = assignMap.get(cellTo.assignmentId)?.specialRoomId;
      if (rid && roomOverflowAt(fromDay, fromPeriod, rid)) specialRoomConflict = true;
    }

    // Check duplicate class/subject on affected days (fromDay, toDay) in simulated schedule
    const affectedDays = fromDay === toDay ? [fromDay] : [fromDay, toDay];
    let duplicateDay = false;
    const duplicateSlotKeysAfter: string[] = [];
    let over5Hours = false;
    let consecutiveCount = 0;
    let lunchBridgeCount = 0;

    for (const d of affectedDays) {
      const dayCells = simSchedule.filter((c) => c.teacherId === tid && c.day === d);
      const byCls = new Map<string, ScheduleCell[]>();
      dayCells.forEach((c) => {
        const arr = byCls.get(c.classId) || [];
        arr.push(c);
        byCls.set(c.classId, arr);
      });
      byCls.forEach((arr) => {
        if (arr.length > 1) {
          // Check if consecutive allowed
          const a = assignMap.get(arr[0].assignmentId);
          if (!a || a.consecutive <= 1) {
            duplicateDay = true;
            arr.forEach((x) => duplicateSlotKeysAfter.push(`${x.day}-${x.period}`));
          }
        }
      });

      const periods = Array.from(new Set(dayCells.map((c) => c.period))).sort((a, b) => a - b);
      if (periods.length > (t.maxDailyHours || 5)) over5Hours = true;
      let run = 1;
      for (let i = 1; i < periods.length; i++) {
        if (periods[i] === periods[i - 1] + 1) {
          run++;
          if (run > consecutiveCount) consecutiveCount = run;
        } else {
          run = 1;
        }
      }
      if (periods.includes(lunchAfter - 1) && periods.includes(lunchAfter)) {
        lunchBridgeCount++;
      }
    }

    const rowHard = Boolean(forbiddenOrLocked || gradeExceeded || specialRoomConflict);
    const rowSoft = Boolean(duplicateDay || over5Hours || consecutiveCount >= 4);
    if (rowHard) hasHardBlock = true;
    if (rowSoft) hasSoftProblems = true;

    teacherRows.push({
      teacherId: tid,
      teacherNo: teacherIdxMap.get(tid) || 0,
      teacherName: t.name,
      fromSlotLabel: formatCell(cellFrom),
      toSlotLabel: formatCell(cellTo),
      duplicateDay,
      gradeExceeded,
      over5Hours,
      consecutiveCount: consecutiveCount >= 3 ? consecutiveCount : 0,
      lunchBridgeCount,
      specialRoomConflict,
      forbiddenOrLocked,
      hasHardBlock: rowHard,
      hasAnyProblem: rowHard || rowSoft,
      duplicateSlotKeysAfter,
    });
  }

  const dNames = project.meta.days;
  const summary =
    involvedTeacherIds.length <= 1
      ? `${dNames[fromDay]}${fromPeriod + 1} → ${dNames[toDay]}${toPeriod + 1} 직접 이동`
      : `${dNames[fromDay]}${fromPeriod + 1} ↔ ${dNames[toDay]}${toPeriod + 1} 연쇄이동 (${involvedTeacherIds.length}명 연동)`;

  return {
    fromDay,
    fromPeriod,
    toDay,
    toPeriod,
    movingToB,
    movingToA,
    involvedTeacherIds,
    teacherRows,
    hasHardBlock,
    hasSoftProblems,
    canChainExecute: !hasHardBlock,
    blockingAtB: Array.from(directBlockersAtB.values()),
    summary,
  };
}

export function executeKempeChainPlan(
  project: TimetableProject,
  plan: KempeChainPlan
): TimetableProject {
  const toBIds = new Set(plan.movingToB.map((c) => c.id));
  const toAIds = new Set(plan.movingToA.map((c) => c.id));
  const nextSchedule = project.schedule.map((c) => {
    if (toBIds.has(c.id)) return { ...c, day: plan.toDay, period: plan.toPeriod };
    if (toAIds.has(c.id)) return { ...c, day: plan.fromDay, period: plan.fromPeriod };
    return c;
  });
  return {
    ...project,
    schedule: nextSchedule,
    updatedAt: new Date().toISOString(),
    version: project.version + 1,
  };
}

/**
 * Option 2 in `연쇄 이동시 문제점` modal:
 * `이동시 이동할 대상교시를 삭제하고 이동한다.`
 * Moves ONLY the selected cell (and its simultaneous bundle) to (toDay, toPeriod)
 * and deletes blocking cell(s) at (toDay, toPeriod) into unassigned!
 */
export function executeDeleteTargetAndMove(
  project: TimetableProject,
  selectedCell: ScheduleCell,
  toDay: number,
  toPeriod: number,
  blockingAtB: ScheduleCell[]
): TimetableProject {
  const bundleIds = new Set(getLinkedBundle(project, selectedCell).map((c) => c.id));
  const deleteIds = new Set(blockingAtB.map((c) => c.id));
  const nextSchedule = project.schedule
    .filter((c) => !deleteIds.has(c.id) || bundleIds.has(c.id))
    .map((c) => (bundleIds.has(c.id) ? { ...c, day: toDay, period: toPeriod } : c));
  return {
    ...project,
    schedule: nextSchedule,
    updatedAt: new Date().toISOString(),
    version: project.version + 1,
  };
}

/**
 * Force-place an unassigned unit at (day, period), deleting any conflicting cells into unassigned
 * (`무조건 삭제하고 배정할까요?`)
 */
export function forcePlaceUnassignedUnit(
  project: TimetableProject,
  unit: { assignmentId: string; teacherId: string; subjectId: string; classId: string; simultaneousGroupId: string },
  day: number,
  period: number
): TimetableProject {
  const teacherMap = new Map(project.teachers.map((t) => [t.id, t]));
  const conflicts = project.schedule.filter((c) => {
    if (c.day !== day || c.period !== period) return false;
    const t = teacherMap.get(c.teacherId);
    return c.classId === unit.classId || (!t?.isVirtual && c.teacherId === unit.teacherId);
  });
  const delIds = new Set(conflicts.flatMap((c) => getLinkedBundle(project, c).map((x) => x.id)));

  const nextSchedule = project.schedule.filter((c) => !delIds.has(c.id));
  nextSchedule.push({
    id: `FORCE_${unit.assignmentId}_${day}_${period}_${Math.random().toString(36).slice(2, 6)}`,
    classId: unit.classId,
    day,
    period,
    teacherId: unit.teacherId,
    subjectId: unit.subjectId,
    assignmentId: unit.assignmentId,
  });

  return {
    ...project,
    schedule: nextSchedule,
    updatedAt: new Date().toISOString(),
    version: project.version + 1,
  };
}
