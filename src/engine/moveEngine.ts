import type {
  TimetableProject,
  ScheduleCell,
  MoveEvaluation,
  MoveStep,
  UnassignedUnit,
} from '../types/timetable';
import { getGradeMaxPeriod } from './diagnostics';

/**
 * Enhanced Comcigan `이동해도될까43M` / `z_이동해도될까` / `수동으로_이동모듈`
 *
 * Supports:
 * 1. Direct free move (🟢)
 * 2. 1-step mutual swap (🔵) — both teacher-row & class-row intuitive swaps
 * 3. 2-step chain displacement / Kempe-like shift (🟣)
 * 4. Soft-warning annotations (same subject same day / >5 daily hrs / lunch bridge)
 * 5. Affected cell/teacher/class metadata so the full board highlights all partner cells on hover!
 */

export interface DetailedMoveEvaluation extends MoveEvaluation {
  affectedCellIds?: string[];
  affectedTeacherIds?: string[];
  affectedClassIds?: string[];
  warnings?: string[];
  partnerCell?: ScheduleCell;
}

export function getLinkedBundle(project: TimetableProject, cell: ScheduleCell): ScheduleCell[] {
  const assign = project.assignments.find((a) => a.id === cell.assignmentId);
  if (!assign?.simultaneousGroupId) return [cell];
  const group = project.simultaneousGroups.find((g) => g.id === assign.simultaneousGroupId);
  if (!group) return [cell];
  const memberSet = new Set(group.assignmentIds);
  const siblings = project.schedule.filter(
    (c) => c.day === cell.day && c.period === cell.period && memberSet.has(c.assignmentId)
  );
  return siblings.length > 0 ? siblings : [cell];
}

function checkPlacementConflicts(
  project: TimetableProject,
  movingCells: ScheduleCell[],
  targetDay: number,
  targetPeriod: number,
  ignoredCellIds: Set<string>
): { ok: boolean; blockingCells: ScheduleCell[]; hardBlockReason?: string } {
  const teacherMap = new Map(project.teachers.map((t) => [t.id, t]));
  const classMap = new Map(project.classes.map((c) => [c.id, c]));
  const assignMap = new Map(project.assignments.map((a) => [a.id, a]));
  const roomMap = new Map(project.specialRooms.map((r) => [r.id, r]));
  const dayName = project.meta.days[targetDay] || '';

  for (const mc of movingCells) {
    if (mc.locked) {
      return { ok: false, blockingCells: [], hardBlockReason: '이동금지(🔒) 잠금된 수업입니다.' };
    }
    const cls = classMap.get(mc.classId);
    const maxP = getGradeMaxPeriod(project, cls?.grade || 1, targetDay);
    if (targetPeriod >= maxP) {
      return {
        ok: false,
        blockingCells: [],
        hardBlockReason: `${cls?.grade || 1}학년 ${dayName}요일 최대 ${maxP}교시 초과`,
      };
    }
    const teacher = teacherMap.get(mc.teacherId);
    if (teacher && teacher.forbiddenSlots.includes(`${targetDay}-${targetPeriod}`)) {
      return {
        ok: false,
        blockingCells: [],
        hardBlockReason: `${teacher.name} 교사 ${dayName} ${targetPeriod + 1}교시 배정금지`,
      };
    }
  }

  const movingTeachers = new Set(movingCells.map((c) => c.teacherId));
  const movingClasses = new Set(movingCells.map((c) => c.classId));
  const movingRooms = new Map<string, number>();
  for (const mc of movingCells) {
    const rid = assignMap.get(mc.assignmentId)?.specialRoomId;
    if (rid) movingRooms.set(rid, (movingRooms.get(rid) || 0) + 1);
  }

  const blockingMap = new Map<string, ScheduleCell>();
  for (const existing of project.schedule) {
    if (existing.day !== targetDay || existing.period !== targetPeriod) continue;
    if (ignoredCellIds.has(existing.id)) continue;

    const teacher = teacherMap.get(existing.teacherId);
    const teacherConflict = !teacher?.isVirtual && movingTeachers.has(existing.teacherId);
    const classConflict = movingClasses.has(existing.classId);

    if (teacherConflict || classConflict) {
      blockingMap.set(existing.id, existing);
    }
  }

  // Check special room capacity
  for (const [rid, needed] of movingRooms.entries()) {
    const room = roomMap.get(rid);
    const cap = room?.capacity || 1;
    const occupants = project.schedule.filter(
      (c) =>
        c.day === targetDay &&
        c.period === targetPeriod &&
        !ignoredCellIds.has(c.id) &&
        assignMap.get(c.assignmentId)?.specialRoomId === rid
    );
    if (occupants.length + needed > cap) {
      if (occupants.length === 0) {
        return { ok: false, blockingCells: [], hardBlockReason: `${room?.name || rid} 수용초과` };
      }
      occupants.forEach((occ) => blockingMap.set(occ.id, occ));
    }
  }

  const blockingCells = Array.from(blockingMap.values());
  if (blockingCells.length === 0) {
    return { ok: true, blockingCells: [] };
  }

  // Expand blocking cells to include any linked simultaneous bundles
  const expanded = new Map<string, ScheduleCell>();
  for (const bc of blockingCells) {
    const bundle = getLinkedBundle(project, bc);
    for (const b of bundle) {
      if (b.locked) {
        return {
          ok: false,
          blockingCells: [],
          hardBlockReason: `대상 교시에 이동금지(🔒) 수업 존재`,
        };
      }
      expanded.set(b.id, b);
    }
  }

  const allBlockers = Array.from(expanded.values());
  const firstB = allBlockers[0];
  const bTeacher = teacherMap.get(firstB.teacherId)?.name || '';
  const bClass = classMap.get(firstB.classId)?.name || '';

  return {
    ok: false,
    blockingCells: allBlockers,
    hardBlockReason: `${bClass} ${bTeacher} 수업과 충돌${allBlockers.length > 1 ? ` 외 ${allBlockers.length - 1}건` : ''}`,
  };
}

function collectSoftWarnings(
  project: TimetableProject,
  movingCells: ScheduleCell[],
  targetDay: number,
  targetPeriod: number,
  ignoredIds: Set<string>
): string[] {
  const warnings: string[] = [];
  const teacherMap = new Map(project.teachers.map((t) => [t.id, t]));
  const subjectMap = new Map(project.subjects.map((s) => [s.id, s]));
  const lunchAfter = project.meta.lunchAfterPeriod || 4;

  const primary = movingCells[0];
  if (!primary) return warnings;

  // Same subject same day warning
  const sameDaySameSubj = project.schedule.some(
    (c) =>
      !ignoredIds.has(c.id) &&
      c.classId === primary.classId &&
      c.day === targetDay &&
      c.subjectId === primary.subjectId
  );
  if (sameDaySameSubj) {
    warnings.push(`동일과목(${subjectMap.get(primary.subjectId)?.shortName || ''}) 같은요일 중복`);
  }

  const teacher = teacherMap.get(primary.teacherId);
  if (teacher && !teacher.isVirtual) {
    const periods = project.schedule
      .filter((c) => !ignoredIds.has(c.id) && c.teacherId === primary.teacherId && c.day === targetDay)
      .map((c) => c.period);
    const uniq = new Set([...periods, targetPeriod]);
    if (uniq.size > (teacher.maxDailyHours || 5)) {
      warnings.push(`${teacher.name} 교사 ${uniq.size}시간(권장 ${teacher.maxDailyHours || 5}h 초과)`);
    }
    if (uniq.has(lunchAfter - 1) && uniq.has(lunchAfter)) {
      warnings.push(`점심 전후(${lunchAfter}·${lunchAfter + 1}교시) 연강`);
    }
  }
  return warnings;
}

export function evaluateCellMoves(
  project: TimetableProject,
  selectedCell: ScheduleCell
): Map<string, DetailedMoveEvaluation> {
  const results = new Map<string, DetailedMoveEvaluation>();
  const bundle = getLinkedBundle(project, selectedCell);
  const bundleIds = new Set(bundle.map((c) => c.id));
  const fromDay = selectedCell.day;
  const fromPeriod = selectedCell.period;
  const teacherMap = new Map(project.teachers.map((t) => [t.id, t]));
  const classMap = new Map(project.classes.map((c) => [c.id, c]));
  const subjectMap = new Map(project.subjects.map((s) => [s.id, s]));
  const days = project.meta.days;

  const describeCell = (c: ScheduleCell) =>
    `${classMap.get(c.classId)?.name || c.classId} ${subjectMap.get(c.subjectId)?.shortName || ''}(${teacherMap.get(c.teacherId)?.name || ''})`;

  for (let d = 0; d < days.length; d++) {
    for (let p = 0; p < 7; p++) {
      const key = `${d}-${p}`;
      if (d === fromDay && p === fromPeriod) {
        results.set(key, {
          day: d,
          period: p,
          status: 'current',
          affectedCellIds: Array.from(bundleIds),
        });
        continue;
      }

      // 1. Direct free move
      const direct = checkPlacementConflicts(project, bundle, d, p, bundleIds);
      if (direct.ok) {
        const warnings = collectSoftWarnings(project, bundle, d, p, bundleIds);
        results.set(key, {
          day: d,
          period: p,
          status: 'free',
          reason:
            bundle.length > 1
              ? `동시수업 ${bundle.length}개 학급 직접 이동 가능`
              : warnings.length > 0
              ? `이동 가능 (참고: ${warnings[0]})`
              : '충돌 없음 — 바로 이동 가능',
          warnings,
          affectedCellIds: Array.from(bundleIds),
          affectedTeacherIds: Array.from(new Set(bundle.map((c) => c.teacherId))),
          affectedClassIds: Array.from(new Set(bundle.map((c) => c.classId))),
          steps: bundle.map((c) => ({
            cellId: c.id,
            fromDay,
            fromPeriod,
            toDay: d,
            toPeriod: p,
            description: `${describeCell(c)}: ${days[fromDay]}${fromPeriod + 1} → ${days[d]}${p + 1}`,
          })),
        });
        continue;
      }

      if (direct.blockingCells.length === 0) {
        results.set(key, {
          day: d,
          period: p,
          status: 'blocked',
          reason: direct.hardBlockReason || '이동 불가',
        });
        continue;
      }

      // 2. Try 1-step mutual swap (blockingCells -> fromDay, fromPeriod)
      const blockers = direct.blockingCells;
      const swapIgnored = new Set([...bundleIds, ...blockers.map((b) => b.id)]);
      const backCheck = checkPlacementConflicts(project, blockers, fromDay, fromPeriod, swapIgnored);
      if (backCheck.ok) {
        const warnings = collectSoftWarnings(project, bundle, d, p, swapIgnored);
        const steps: MoveStep[] = [
          ...bundle.map((c) => ({
            cellId: c.id,
            fromDay,
            fromPeriod,
            toDay: d,
            toPeriod: p,
            description: `${describeCell(c)}: ${days[fromDay]}${fromPeriod + 1} → ${days[d]}${p + 1}`,
          })),
          ...blockers.map((b) => ({
            cellId: b.id,
            fromDay: d,
            fromPeriod: p,
            toDay: fromDay,
            toPeriod: fromPeriod,
            description: `${describeCell(b)}: ${days[d]}${p + 1} → ${days[fromDay]}${fromPeriod + 1}`,
          })),
        ];
        results.set(key, {
          day: d,
          period: p,
          status: 'swap1',
          reason: `1:1 맞교환: ${describeCell(blockers[0])}${blockers.length > 1 ? ` 외 ${blockers.length - 1}건` : ''}`,
          warnings,
          partnerCell: blockers[0],
          affectedCellIds: Array.from(swapIgnored),
          affectedTeacherIds: Array.from(new Set([...bundle, ...blockers].map((c) => c.teacherId))),
          affectedClassIds: Array.from(new Set([...bundle, ...blockers].map((c) => c.classId))),
          steps,
        });
        continue;
      }

      // 3. Try 2-step chain displacement (blocker(s) -> another free slot (d2, p2))
      if (blockers.length <= 2) {
        let foundChain: MoveStep[] | null = null;
        let chainDesc = '';
        outer: for (let d2 = 0; d2 < days.length; d2++) {
          for (let p2 = 0; p2 < 7; p2++) {
            if ((d2 === d && p2 === p) || (d2 === fromDay && p2 === fromPeriod)) continue;
            const hopCheck = checkPlacementConflicts(project, blockers, d2, p2, swapIgnored);
            if (hopCheck.ok) {
              foundChain = [
                ...bundle.map((c) => ({
                  cellId: c.id,
                  fromDay,
                  fromPeriod,
                  toDay: d,
                  toPeriod: p,
                  description: `${describeCell(c)}: ${days[fromDay]}${fromPeriod + 1} → ${days[d]}${p + 1}`,
                })),
                ...blockers.map((b) => ({
                  cellId: b.id,
                  fromDay: d,
                  fromPeriod: p,
                  toDay: d2,
                  toPeriod: p2,
                  description: `${describeCell(b)}: ${days[d]}${p + 1} → ${days[d2]}${p2 + 1}`,
                })),
              ];
              chainDesc = `연쇄이동(2단계): ${describeCell(blockers[0])} → ${days[d2]}${p2 + 1}교시`;
              break outer;
            }
          }
        }
        if (foundChain) {
          results.set(key, {
            day: d,
            period: p,
            status: 'chain',
            reason: chainDesc,
            partnerCell: blockers[0],
            affectedCellIds: Array.from(swapIgnored),
            affectedTeacherIds: Array.from(new Set([...bundle, ...blockers].map((c) => c.teacherId))),
            affectedClassIds: Array.from(new Set([...bundle, ...blockers].map((c) => c.classId))),
            steps: foundChain,
          });
          continue;
        }
      }

      results.set(key, {
        day: d,
        period: p,
        status: 'blocked',
        reason: direct.hardBlockReason || '교환 불가',
        affectedCellIds: blockers.map((b) => b.id),
      });
    }
  }

  return results;
}

export function evaluateUnassignedPlacement(
  project: TimetableProject,
  unit: UnassignedUnit
): Map<string, DetailedMoveEvaluation> {
  const results = new Map<string, DetailedMoveEvaluation>();
  const days = project.meta.days;

  let unitsToPlace: UnassignedUnit[] = [unit];
  if (unit.simultaneousGroupId) {
    const grp = project.simultaneousGroups.find((g) => g.id === unit.simultaneousGroupId);
    if (grp) {
      const assignedByAid = new Map<string, number>();
      project.schedule.forEach((c) =>
        assignedByAid.set(c.assignmentId, (assignedByAid.get(c.assignmentId) || 0) + 1)
      );
      const seenCls = new Set<string>();
      const grpUnits: UnassignedUnit[] = [];
      for (const aid of grp.assignmentIds) {
        const a = project.assignments.find((x) => x.id === aid);
        if (!a || seenCls.has(a.classId)) continue;
        const rem = a.hours - (assignedByAid.get(a.id) || 0);
        if (rem > 0) {
          seenCls.add(a.classId);
          grpUnits.push({
            assignmentId: a.id,
            teacherId: a.teacherId,
            subjectId: a.subjectId,
            classId: a.classId,
            remainingHours: rem,
            totalHours: a.hours,
            simultaneousGroupId: a.simultaneousGroupId,
            specialRoomId: a.specialRoomId,
            consecutive: a.consecutive,
          });
        }
      }
      if (grpUnits.length > 0) unitsToPlace = grpUnits;
    }
  }

  const fakeCells: ScheduleCell[] = unitsToPlace.map((u, i) => ({
    id: `FAKE_${i}`,
    classId: u.classId,
    day: -1,
    period: -1,
    teacherId: u.teacherId,
    subjectId: u.subjectId,
    assignmentId: u.assignmentId,
  }));

  for (let d = 0; d < days.length; d++) {
    for (let p = 0; p < 7; p++) {
      const check = checkPlacementConflicts(project, fakeCells, d, p, new Set());
      if (check.ok) {
        const warnings = collectSoftWarnings(project, fakeCells, d, p, new Set());
        results.set(`${d}-${p}`, {
          day: d,
          period: p,
          status: 'free',
          warnings,
          reason:
            fakeCells.length > 1
              ? `동시수업 ${fakeCells.length}학급 일괄 배정 가능`
              : warnings.length > 0
              ? `배정 가능 (참고: ${warnings[0]})`
              : '배정 가능',
        });
      } else {
        results.set(`${d}-${p}`, {
          day: d,
          period: p,
          status: 'blocked',
          reason: check.hardBlockReason || '충돌',
        });
      }
    }
  }

  return results;
}

export function applyMoveSteps(
  project: TimetableProject,
  steps: MoveStep[]
): TimetableProject {
  const stepMap = new Map(steps.map((s) => [s.cellId, s]));
  const nextSchedule = project.schedule.map((cell) => {
    const st = stepMap.get(cell.id);
    if (!st) return cell;
    return { ...cell, day: st.toDay, period: st.toPeriod };
  });
  return {
    ...project,
    schedule: nextSchedule,
    updatedAt: new Date().toISOString(),
    version: project.version + 1,
  };
}

export function placeUnassignedUnitAt(
  project: TimetableProject,
  unit: UnassignedUnit,
  day: number,
  period: number
): TimetableProject {
  const newCells: ScheduleCell[] = [];
  if (unit.simultaneousGroupId) {
    const grp = project.simultaneousGroups.find((g) => g.id === unit.simultaneousGroupId);
    if (grp) {
      const assignedByAid = new Map<string, number>();
      project.schedule.forEach((c) =>
        assignedByAid.set(c.assignmentId, (assignedByAid.get(c.assignmentId) || 0) + 1)
      );
      const seenCls = new Set<string>();
      for (const aid of grp.assignmentIds) {
        const a = project.assignments.find((x) => x.id === aid);
        if (!a || seenCls.has(a.classId)) continue;
        const rem = a.hours - (assignedByAid.get(a.id) || 0);
        if (rem > 0) {
          seenCls.add(a.classId);
          newCells.push({
            id: `CELL_${a.id}_${day}_${period}_${Math.random().toString(36).slice(2, 7)}`,
            classId: a.classId,
            day,
            period,
            teacherId: a.teacherId,
            subjectId: a.subjectId,
            assignmentId: a.id,
          });
        }
      }
    }
  }
  if (newCells.length === 0) {
    newCells.push({
      id: `CELL_${unit.assignmentId}_${day}_${period}_${Math.random().toString(36).slice(2, 7)}`,
      classId: unit.classId,
      day,
      period,
      teacherId: unit.teacherId,
      subjectId: unit.subjectId,
      assignmentId: unit.assignmentId,
    });
  }
  return {
    ...project,
    schedule: [...project.schedule, ...newCells],
    updatedAt: new Date().toISOString(),
    version: project.version + 1,
  };
}

export function removeCellBundle(project: TimetableProject, cell: ScheduleCell): TimetableProject {
  const bundle = getLinkedBundle(project, cell);
  const removeIds = new Set(bundle.map((c) => c.id));
  return {
    ...project,
    schedule: project.schedule.filter((c) => !removeIds.has(c.id)),
    updatedAt: new Date().toISOString(),
    version: project.version + 1,
  };
}

export function toggleCellBundleLock(project: TimetableProject, cell: ScheduleCell): TimetableProject {
  const bundle = getLinkedBundle(project, cell);
  const ids = new Set(bundle.map((c) => c.id));
  const nextLocked = !cell.locked;
  return {
    ...project,
    schedule: project.schedule.map((c) => (ids.has(c.id) ? { ...c, locked: nextLocked } : c)),
    updatedAt: new Date().toISOString(),
    version: project.version + 1,
  };
}

export function toggleTeacherForbiddenSlot(
  project: TimetableProject,
  teacherId: string,
  day: number,
  period: number
): TimetableProject {
  const key = `${day}-${period}`;
  return {
    ...project,
    teachers: project.teachers.map((t) => {
      if (t.id !== teacherId) return t;
      const exists = t.forbiddenSlots.includes(key);
      return {
        ...t,
        forbiddenSlots: exists
          ? t.forbiddenSlots.filter((x) => x !== key)
          : [...t.forbiddenSlots, key],
      };
    }),
    updatedAt: new Date().toISOString(),
    version: project.version + 1,
  };
}
