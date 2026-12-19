import type {
  TimetableProject,
  ScheduleCell,
  TeachingAssignment,
  SolverProgress,
} from '../types/timetable';
import { getGradeMaxPeriod } from './diagnostics';

/**
 * Comcigan Multi-Phase AI Auto-Scheduler & Optimizer
 * Mirrors the reverse-engineered VB6 modules in `ju_hour2.exe`:
 * - Phase 1: `AI_동시수업` (Simultaneous / High-school Credit System A~J blocks)
 * - Phase 2: `AI_연속수업` & `AI_특별실` (Consecutive 2~3hr blocks & Special rooms)
 * - Phase 3: `z_자동배정` (General lessons via MRV + soft-constraint scoring)
 * - Phase 4: `AI_미배정해결` (Ejection-chain / swap repair for leftover lessons)
 * - Phase 5: `최적화하기` (`z_요일별동일과목`, `AI_5시간`, `AI_점심시간`, `z_학급균형_S`)
 */

export interface SolverOptions {
  keepLocked: boolean;
  keepExisting?: boolean; // true = '미배정 전체 자동배정하기' (현재 배정 유지하고 미배정만 채우기)
  avoidSameSubjectSameDay: boolean;
  avoidLunchBridge: boolean;
  respectMaxDailyHours: boolean;
  optimizePasses: number;
}

export const DEFAULT_SOLVER_OPTIONS: SolverOptions = {
  keepLocked: true,
  avoidSameSubjectSameDay: true,
  avoidLunchBridge: true,
  respectMaxDailyHours: true,
  optimizePasses: 400,
};

function yieldToUI(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export async function runComciganAutoSolver(
  project: TimetableProject,
  options: SolverOptions = DEFAULT_SOLVER_OPTIONS,
  onProgress?: (p: SolverProgress) => void
): Promise<{ project: TimetableProject; logs: string[]; assigned: number; total: number }> {
  const logs: string[] = [];
  const pushLog = (msg: string, phase: string, percent: number, assigned: number, total: number) => {
    logs.push(msg);
    onProgress?.({ running: true, phase, percent, assigned, total, logs: [...logs] });
  };

  const teacherMap = new Map(project.teachers.map((t) => [t.id, t]));
  const classMap = new Map(project.classes.map((c) => [c.id, c]));
  const assignMap = new Map(project.assignments.map((a) => [a.id, a]));
  const roomMap = new Map(project.specialRooms.map((r) => [r.id, r]));
  const daysCount = project.meta.days.length;
  const lunchAfter = project.meta.lunchAfterPeriod || 4;
  const totalRequired = project.assignments.reduce((s, a) => s + a.hours, 0);

  // Start from existing schedule (keepExisting), locked cells (keepLocked), or blank schedule
  const schedule: ScheduleCell[] = options.keepExisting
    ? project.schedule.map((c) => ({ ...c }))
    : options.keepLocked
    ? project.schedule.filter((c) => c.locked).map((c) => ({ ...c }))
    : [];

  // Fast lookup indexes
  const teacherOcc = new Map<string, ScheduleCell[]>(); // `tid|d|p`
  const classOcc = new Map<string, ScheduleCell[]>(); // `cid|d|p`
  const roomOcc = new Map<string, ScheduleCell[]>(); // `rid|d|p`
  const assignedCount = new Map<string, number>();

  const addCell = (cell: ScheduleCell) => {
    schedule.push(cell);
    const tk = `${cell.teacherId}|${cell.day}|${cell.period}`;
    const ck = `${cell.classId}|${cell.day}|${cell.period}`;
    (teacherOcc.get(tk) || (teacherOcc.set(tk, []), teacherOcc.get(tk)!)).push(cell);
    (classOcc.get(ck) || (classOcc.set(ck, []), classOcc.get(ck)!)).push(cell);
    const rid = assignMap.get(cell.assignmentId)?.specialRoomId;
    if (rid) {
      const rk = `${rid}|${cell.day}|${cell.period}`;
      (roomOcc.get(rk) || (roomOcc.set(rk, []), roomOcc.get(rk)!)).push(cell);
    }
    assignedCount.set(cell.assignmentId, (assignedCount.get(cell.assignmentId) || 0) + 1);
  };

  const removeCell = (cell: ScheduleCell) => {
    const idx = schedule.indexOf(cell);
    if (idx !== -1) schedule.splice(idx, 1);
    const tk = `${cell.teacherId}|${cell.day}|${cell.period}`;
    const ck = `${cell.classId}|${cell.day}|${cell.period}`;
    const tArr = teacherOcc.get(tk);
    if (tArr) teacherOcc.set(tk, tArr.filter((x) => x !== cell));
    const cArr = classOcc.get(ck);
    if (cArr) classOcc.set(ck, cArr.filter((x) => x !== cell));
    const rid = assignMap.get(cell.assignmentId)?.specialRoomId;
    if (rid) {
      const rk = `${rid}|${cell.day}|${cell.period}`;
      const rArr = roomOcc.get(rk);
      if (rArr) roomOcc.set(rk, rArr.filter((x) => x !== cell));
    }
    assignedCount.set(cell.assignmentId, Math.max(0, (assignedCount.get(cell.assignmentId) || 1) - 1));
  };

  // Index initial locked cells
  const initCells = [...schedule];
  schedule.length = 0;
  initCells.forEach(addCell);

  const canPlaceSingle = (
    a: TeachingAssignment,
    day: number,
    period: number,
    ignoreCell?: ScheduleCell
  ): boolean => {
    const cls = classMap.get(a.classId);
    const maxP = getGradeMaxPeriod(project, cls?.grade || 1, day);
    if (period < 0 || period >= maxP) return false;
    const teacher = teacherMap.get(a.teacherId);
    if (teacher?.forbiddenSlots.includes(`${day}-${period}`)) return false;

    if (!teacher?.isVirtual) {
      const tList = teacherOcc.get(`${a.teacherId}|${day}|${period}`) || [];
      if (tList.some((c) => c !== ignoreCell)) return false;
    }
    const cList = classOcc.get(`${a.classId}|${day}|${period}`) || [];
    if (cList.some((c) => c !== ignoreCell)) return false;

    if (a.specialRoomId) {
      const cap = roomMap.get(a.specialRoomId)?.capacity || 1;
      const rList = (roomOcc.get(`${a.specialRoomId}|${day}|${period}`) || []).filter(
        (c) => c !== ignoreCell
      );
      if (rList.length >= cap) return false;
    }
    return true;
  };

  // Soft penalty score (lower is better)
  const scoreSlot = (a: TeachingAssignment, day: number, period: number): number => {
    let score = Math.random() * 0.8; // slight tie-breaking jitter
    const teacher = teacherMap.get(a.teacherId);

    // 1. Same subject same day penalty (z_요일별동일과목)
    if (options.avoidSameSubjectSameDay && a.consecutive === 1) {
      let sameSubj = 0;
      for (let p = 0; p < 7; p++) {
        const list = classOcc.get(`${a.classId}|${day}|${p}`) || [];
        if (list.some((c) => c.subjectId === a.subjectId)) sameSubj++;
      }
      if (sameSubj > 0) score += 80 * sameSubj;
    }

    if (teacher && !teacher.isVirtual) {
      // 2. Daily load & 5-hour cap (AI_5시간)
      let dailyCount = 0;
      const occupiedPeriods = new Set<number>();
      for (let p = 0; p < 7; p++) {
        if ((teacherOcc.get(`${a.teacherId}|${day}|${p}`) || []).length > 0) {
          dailyCount++;
          occupiedPeriods.add(p);
        }
      }
      score += dailyCount * 4;
      if (options.respectMaxDailyHours && dailyCount >= (teacher.maxDailyHours || 5)) {
        score += 120;
      }

      // 3. Consecutive 4 periods check
      occupiedPeriods.add(period);
      let consec = 1;
      for (let p = period - 1; p >= 0 && occupiedPeriods.has(p); p--) consec++;
      for (let p = period + 1; p < 7 && occupiedPeriods.has(p); p++) consec++;
      if (consec >= 4) score += 70;
      else if (consec === 3) score += 12;

      // 4. Lunch bridge check (AI_점심시간)
      if (options.avoidLunchBridge) {
        if (
          (period === lunchAfter - 1 && occupiedPeriods.has(lunchAfter)) ||
          (period === lunchAfter && occupiedPeriods.has(lunchAfter - 1))
        ) {
          score += 22;
        }
      }
    }

    // 5. Morning/afternoon balance for classes
    if (period >= 5) score += 2;
    return score;
  };

  pushLog(
    `[1/5 AI_동시수업] 동시수업/고교학점제 타임블록 ${project.simultaneousGroups.length}개 배정 시작...`,
    'AI_동시수업',
    10,
    schedule.length,
    totalRequired
  );
  await yieldToUI();

  // --- PHASE 1: Simultaneous Groups (`AI_동시수업`) ---
  // Sort by largest group / highest hours first
  const sortedGroups = [...project.simultaneousGroups].sort(
    (a, b) => b.assignmentIds.length * b.hours - a.assignmentIds.length * a.hours
  );

  for (const grp of sortedGroups) {
    // Build per-hour slices: for each hour 0..grp.hours-1, pick one remaining assignment per class
    const usedDays = new Set<number>();
    for (let h = 0; h < grp.hours; h++) {
      const slice: TeachingAssignment[] = [];
      const seenCls = new Set<string>();
      for (const aid of grp.assignmentIds) {
        const a = assignMap.get(aid);
        if (!a || seenCls.has(a.classId)) continue;
        const placed = assignedCount.get(a.id) || 0;
        if (placed < a.hours) {
          seenCls.add(a.classId);
          slice.push(a);
        }
      }
      if (slice.length === 0) break;

      // Find best (day, period) where ALL members of slice can be placed simultaneously
      let bestSlot: { day: number; period: number; score: number } | null = null;
      for (let d = 0; d < daysCount; d++) {
        for (let p = 0; p < 7; p++) {
          let allOk = true;
          let sumScore = usedDays.has(d) ? 100 : 0;
          // Also avoid internal teacher duplicates inside the same slice
          const sliceTeachers = new Set<string>();
          for (const a of slice) {
            const t = teacherMap.get(a.teacherId);
            if (!t?.isVirtual && sliceTeachers.has(a.teacherId)) {
              allOk = false;
              break;
            }
            sliceTeachers.add(a.teacherId);
            if (!canPlaceSingle(a, d, p)) {
              allOk = false;
              break;
            }
            sumScore += scoreSlot(a, d, p);
          }
          if (allOk && (!bestSlot || sumScore < bestSlot.score)) {
            bestSlot = { day: d, period: p, score: sumScore };
          }
        }
      }

      if (bestSlot) {
        usedDays.add(bestSlot.day);
        for (const a of slice) {
          addCell({
            id: `AI_SIM_${a.id}_${bestSlot.day}_${bestSlot.period}_${schedule.length}`,
            classId: a.classId,
            day: bestSlot.day,
            period: bestSlot.period,
            teacherId: a.teacherId,
            subjectId: a.subjectId,
            assignmentId: a.id,
          });
        }
      }
    }
  }

  pushLog(
    `[2/5 AI_연속수업·특별실] 동시수업 배정 완료 (${schedule.length}시수). 연속수업 및 특별실 배정 시작...`,
    'AI_연속수업·특별실',
    30,
    schedule.length,
    totalRequired
  );
  await yieldToUI();

  // --- PHASE 2: Consecutive blocks (2 or 3 hours) & Special room assignments ---
  const consecAssigns = project.assignments.filter((a) => a.consecutive > 1);
  for (const a of consecAssigns) {
    while ((assignedCount.get(a.id) || 0) + a.consecutive <= a.hours) {
      let best: { day: number; period: number; score: number } | null = null;
      for (let d = 0; d < daysCount; d++) {
        for (let p = 0; p <= 7 - a.consecutive; p++) {
          // Don't cross lunch break for consecutive classes
          if (p < lunchAfter && p + a.consecutive > lunchAfter) continue;
          let ok = true;
          let sc = 0;
          for (let k = 0; k < a.consecutive; k++) {
            if (!canPlaceSingle(a, d, p + k)) {
              ok = false;
              break;
            }
            sc += scoreSlot(a, d, p + k);
          }
          if (ok && (!best || sc < best.score)) best = { day: d, period: p, score: sc };
        }
      }
      if (!best) break;
      for (let k = 0; k < a.consecutive; k++) {
        addCell({
          id: `AI_CON_${a.id}_${best.day}_${best.period + k}_${schedule.length}`,
          classId: a.classId,
          day: best.day,
          period: best.period + k,
          teacherId: a.teacherId,
          subjectId: a.subjectId,
          assignmentId: a.id,
        });
      }
    }
  }

  pushLog(
    `[3/5 z_자동배정] 일반 교과목 MRV(최소잔여교시 우선) 자동배정 실행 중...`,
    'z_자동배정',
    55,
    schedule.length,
    totalRequired
  );
  await yieldToUI();

  // --- PHASE 3: General MRV Assignment (`z_자동배정`) ---
  // Build remaining unit list sorted by constrainedness (forbidden slots + special room + teacher load)
  const teacherTotalHours = new Map<string, number>();
  project.assignments.forEach((a) =>
    teacherTotalHours.set(a.teacherId, (teacherTotalHours.get(a.teacherId) || 0) + a.hours)
  );

  const remainingUnits: TeachingAssignment[] = [];
  for (const a of project.assignments) {
    const rem = a.hours - (assignedCount.get(a.id) || 0);
    for (let i = 0; i < rem; i++) remainingUnits.push(a);
  }

  // Sort: teachers with forbidden slots first, then special rooms, then highest teacher load
  remainingUnits.sort((a, b) => {
    const ta = teacherMap.get(a.teacherId);
    const tb = teacherMap.get(b.teacherId);
    const fa = (ta?.forbiddenSlots.length || 0) * 10 + (a.specialRoomId ? 50 : 0);
    const fb = (tb?.forbiddenSlots.length || 0) * 10 + (b.specialRoomId ? 50 : 0);
    if (fb !== fa) return fb - fa;
    return (teacherTotalHours.get(b.teacherId) || 0) - (teacherTotalHours.get(a.teacherId) || 0);
  });

  const failedUnits: TeachingAssignment[] = [];
  for (let i = 0; i < remainingUnits.length; i++) {
    const a = remainingUnits[i];
    if ((assignedCount.get(a.id) || 0) >= a.hours) continue;
    let best: { day: number; period: number; score: number } | null = null;
    for (let d = 0; d < daysCount; d++) {
      for (let p = 0; p < 7; p++) {
        if (!canPlaceSingle(a, d, p)) continue;
        const sc = scoreSlot(a, d, p);
        if (!best || sc < best.score) best = { day: d, period: p, score: sc };
      }
    }
    if (best) {
      addCell({
        id: `AI_GEN_${a.id}_${best.day}_${best.period}_${schedule.length}`,
        classId: a.classId,
        day: best.day,
        period: best.period,
        teacherId: a.teacherId,
        subjectId: a.subjectId,
        assignmentId: a.id,
      });
    } else {
      failedUnits.push(a);
    }
  }

  pushLog(
    `[4/5 AI_미배정해결] 1차 배정 완료 (${schedule.length}/${totalRequired}). 미배정 ${failedUnits.length}건 연쇄이동 해결 시도...`,
    'AI_미배정해결',
    75,
    schedule.length,
    totalRequired
  );
  await yieldToUI();

  // --- PHASE 4: Ejection-Chain / Swap Repair (`AI_미배정해결`) ---
  let resolvedCount = 0;
  for (const a of failedUnits) {
    if ((assignedCount.get(a.id) || 0) >= a.hours) continue;
    let placed = false;
    const cls = classMap.get(a.classId);
    const teacher = teacherMap.get(a.teacherId);

    outerRepair: for (let d = 0; d < daysCount; d++) {
      const maxP = getGradeMaxPeriod(project, cls?.grade || 1, d);
      for (let p = 0; p < maxP; p++) {
        if (teacher?.forbiddenSlots.includes(`${d}-${p}`)) continue;
        // Identify blocking cells at (d, p)
        const blockers = new Set<ScheduleCell>();
        if (!teacher?.isVirtual) {
          (teacherOcc.get(`${a.teacherId}|${d}|${p}`) || []).forEach((c) => blockers.add(c));
        }
        (classOcc.get(`${a.classId}|${d}|${p}`) || []).forEach((c) => blockers.add(c));
        if (a.specialRoomId) {
          const cap = roomMap.get(a.specialRoomId)?.capacity || 1;
          const rList = roomOcc.get(`${a.specialRoomId}|${d}|${p}`) || [];
          if (rList.length >= cap) rList.forEach((c) => blockers.add(c));
        }

        if (blockers.size === 1) {
          const bCell = Array.from(blockers)[0];
          const bAssign = assignMap.get(bCell.assignmentId);
          if (bCell.locked || !bAssign || bAssign.simultaneousGroupId) continue;

          // Try relocating bCell to another free slot (d2, p2)
          for (let d2 = 0; d2 < daysCount; d2++) {
            for (let p2 = 0; p2 < 7; p2++) {
              if (d2 === d && p2 === p) continue;
              if (canPlaceSingle(bAssign, d2, p2, bCell)) {
                // Execute ejection move!
                removeCell(bCell);
                addCell({ ...bCell, day: d2, period: p2 });
                addCell({
                  id: `AI_REP_${a.id}_${d}_${p}_${schedule.length}`,
                  classId: a.classId,
                  day: d,
                  period: p,
                  teacherId: a.teacherId,
                  subjectId: a.subjectId,
                  assignmentId: a.id,
                });
                resolvedCount++;
                placed = true;
                break outerRepair;
              }
            }
          }
        }
      }
    }
    if (!placed) {
      // Still unassigned; remains visible in 미배정도구 for manual or 2nd pass resolution
    }
  }

  pushLog(
    `[5/5 최적화하기] 연쇄이동으로 ${resolvedCount}건 추가 해결. 품질 최적화(동일과목/5시간/점심전후) 실행 중...`,
    '최적화하기',
    88,
    schedule.length,
    totalRequired
  );
  await yieldToUI();

  // --- PHASE 5: Soft-Constraint Local Search Optimization (`최적화하기`) ---
  let improvements = 0;
  const movableCells = schedule.filter((c) => {
    const a = assignMap.get(c.assignmentId);
    return !c.locked && a && !a.simultaneousGroupId && a.consecutive === 1;
  });

  for (let iter = 0; iter < options.optimizePasses && movableCells.length > 0; iter++) {
    const cell = movableCells[Math.floor(Math.random() * movableCells.length)];
    const a = assignMap.get(cell.assignmentId);
    if (!a) continue;

    // Temporarily remove to evaluate current score vs candidate slots
    const curD = cell.day;
    const curP = cell.period;
    removeCell(cell);
    const curScore = scoreSlot(a, curD, curP);

    let bestD = curD;
    let bestP = curP;
    let bestScore = curScore;

    for (let d = 0; d < daysCount; d++) {
      for (let p = 0; p < 7; p++) {
        if (d === curD && p === curP) continue;
        if (!canPlaceSingle(a, d, p)) continue;
        const sc = scoreSlot(a, d, p);
        if (sc + 3 < bestScore) {
          bestScore = sc;
          bestD = d;
          bestP = p;
        }
      }
    }

    cell.day = bestD;
    cell.period = bestP;
    addCell(cell);
    if (bestD !== curD || bestP !== curP) improvements++;
  }

  const finalAssigned = schedule.length;
  pushLog(
    `완료! 총 ${finalAssigned}/${totalRequired}시수 배정 (${totalRequired - finalAssigned}시수 미배정), 최적화 개선 ${improvements}회`,
    '완료',
    100,
    finalAssigned,
    totalRequired
  );

  return {
    project: {
      ...project,
      schedule,
      updatedAt: new Date().toISOString(),
      version: project.version + 1,
    },
    logs,
    assigned: finalAssigned,
    total: totalRequired,
  };
}
