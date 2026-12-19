import type {
  TimetableProject,
  UnassignedUnit,
  DiagnosticIssue,
  ScheduleCell,
} from '../types/timetable';

export function getGradeMaxPeriod(
  project: TimetableProject,
  grade: number,
  day: number
): number {
  const arr = project.meta.dailyPeriodsByGrade[String(grade)];
  if (!arr || day < 0 || day >= arr.length) return 6;
  return arr[day];
}

export function getMaxPeriodsForDay(project: TimetableProject, day: number): number {
  return Math.max(
    ...Object.values(project.meta.dailyPeriodsByGrade).map((a) => a[day] ?? 6),
    6
  );
}

export function getUnassignedUnits(project: TimetableProject): UnassignedUnit[] {
  const assignedCountByAid = new Map<string, number>();
  for (const cell of project.schedule) {
    assignedCountByAid.set(
      cell.assignmentId,
      (assignedCountByAid.get(cell.assignmentId) || 0) + 1
    );
  }

  const units: UnassignedUnit[] = [];
  for (const a of project.assignments) {
    const placed = assignedCountByAid.get(a.id) || 0;
    const rem = a.hours - placed;
    if (rem > 0) {
      units.push({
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
  return units;
}

export function analyzeTimetable(project: TimetableProject): {
  issues: DiagnosticIssue[];
  stats: {
    totalRequiredHours: number;
    assignedHours: number;
    unassignedHours: number;
    errorCount: number;
    warningCount: number;
    sameSubjectSameDayCount: number;
    over5HoursCount: number;
    consecutive4Count: number;
    lunchBridgeCount: number;
  };
} {
  const issues: DiagnosticIssue[] = [];
  const teacherMap = new Map(project.teachers.map((t) => [t.id, t]));
  const classMap = new Map(project.classes.map((c) => [c.id, c]));
  const subjectMap = new Map(project.subjects.map((s) => [s.id, s]));
  const assignMap = new Map(project.assignments.map((a) => [a.id, a]));
  const roomMap = new Map(project.specialRooms.map((r) => [r.id, r]));
  const days = project.meta.days;

  const totalRequiredHours = project.assignments.reduce((s, a) => s + a.hours, 0);
  const assignedHours = project.schedule.length;

  // Group cells by teacher-slot, class-slot, room-slot
  const byTeacherSlot = new Map<string, ScheduleCell[]>();
  const byClassSlot = new Map<string, ScheduleCell[]>();
  const byRoomSlot = new Map<string, ScheduleCell[]>();

  for (const cell of project.schedule) {
    const tKey = `${cell.teacherId}|${cell.day}|${cell.period}`;
    const cKey = `${cell.classId}|${cell.day}|${cell.period}`;
    const tArr = byTeacherSlot.get(tKey) || [];
    tArr.push(cell);
    byTeacherSlot.set(tKey, tArr);

    const cArr = byClassSlot.get(cKey) || [];
    cArr.push(cell);
    byClassSlot.set(cKey, cArr);

    const a = assignMap.get(cell.assignmentId);
    if (a?.specialRoomId) {
      const rKey = `${a.specialRoomId}|${cell.day}|${cell.period}`;
      const rArr = byRoomSlot.get(rKey) || [];
      rArr.push(cell);
      byRoomSlot.set(rKey, rArr);
    }

    // Forbidden slot check
    const teacher = teacherMap.get(cell.teacherId);
    if (teacher && teacher.forbiddenSlots.includes(`${cell.day}-${cell.period}`)) {
      issues.push({
        id: `FORB_${cell.id}`,
        severity: 'error',
        category: '배정금지위반',
        message: `${teacher.name} 교사 ${days[cell.day]} ${cell.period + 1}교시 배정금지 위반`,
        teacherId: teacher.id,
        classId: cell.classId,
        day: cell.day,
        period: cell.period,
      });
    }
  }

  // 1. Teacher conflicts
  byTeacherSlot.forEach((cells) => {
    if (cells.length > 1) {
      const t = teacherMap.get(cells[0].teacherId);
      if (t?.isVirtual) return; // virtual rooms may overlap if needed
      const clsNames = cells.map((c) => classMap.get(c.classId)?.name || c.classId).join(', ');
      issues.push({
        id: `TCONF_${cells[0].teacherId}_${cells[0].day}_${cells[0].period}`,
        severity: 'error',
        category: '교사중복',
        message: `${t?.name || cells[0].teacherId} 교사 ${days[cells[0].day]} ${cells[0].period + 1}교시 중복 배정 (${clsNames})`,
        teacherId: cells[0].teacherId,
        day: cells[0].day,
        period: cells[0].period,
      });
    }
  });

  // 2. Class conflicts (ignore intentional CoTeachingPair same-subject 2-teacher cells!)
  const coTeachKeys = new Set<string>();
  (project.coTeachingPairs || []).forEach((cp) => {
    coTeachKeys.add(`${cp.classId}|${cp.subjectId}|${cp.primaryTeacherId}|${cp.secondaryTeacherId}`);
    coTeachKeys.add(`${cp.classId}|${cp.subjectId}|${cp.secondaryTeacherId}|${cp.primaryTeacherId}`);
  });

  byClassSlot.forEach((cells) => {
    if (cells.length > 1) {
      if (
        cells.length === 2 &&
        cells[0].subjectId === cells[1].subjectId &&
        coTeachKeys.has(
          `${cells[0].classId}|${cells[0].subjectId}|${cells[0].teacherId}|${cells[1].teacherId}`
        )
      ) {
        return; // valid 복수교사 공동수업
      }
      const cls = classMap.get(cells[0].classId);
      const subjs = cells.map((c) => subjectMap.get(c.subjectId)?.shortName || '').join(', ');
      issues.push({
        id: `CCONF_${cells[0].classId}_${cells[0].day}_${cells[0].period}`,
        severity: 'error',
        category: '학급중복',
        message: `${cls?.name || cells[0].classId} 학급 ${days[cells[0].day]} ${cells[0].period + 1}교시 중복 배정 (${subjs})`,
        classId: cells[0].classId,
        day: cells[0].day,
        period: cells[0].period,
      });
    }
  });

  // 3. Special room conflicts
  byRoomSlot.forEach((cells, key) => {
    const roomId = key.split('|')[0];
    const room = roomMap.get(roomId);
    const cap = room?.capacity || 1;
    if (cells.length > cap) {
      issues.push({
        id: `RCONF_${key}`,
        severity: 'error',
        category: '특별실중복',
        message: `${room?.name || roomId} ${days[cells[0].day]} ${cells[0].period + 1}교시 수용초과 (${cells.length}/${cap}학급)`,
        day: cells[0].day,
        period: cells[0].period,
      });
    }
  });

  // 4. Unassigned units
  const unassignedUnits = getUnassignedUnits(project);
  let unassignedHours = 0;
  for (const u of unassignedUnits) {
    unassignedHours += u.remainingHours;
    const t = teacherMap.get(u.teacherId);
    const c = classMap.get(u.classId);
    const s = subjectMap.get(u.subjectId);
    issues.push({
      id: `UNASSIGN_${u.assignmentId}`,
      severity: 'warning',
      category: '미배정시수',
      message: `${t?.name || ''} · ${c?.name || ''} · ${s?.shortName || ''} 미배정 ${u.remainingHours}시간`,
      teacherId: u.teacherId,
      classId: u.classId,
    });
  }

  // 5. Same subject same day (for non-consecutive assignments)
  let sameSubjectSameDayCount = 0;
  const byClassDaySubj = new Map<string, ScheduleCell[]>();
  for (const cell of project.schedule) {
    const a = assignMap.get(cell.assignmentId);
    if (a && a.consecutive > 1) continue;
    const key = `${cell.classId}|${cell.day}|${cell.subjectId}`;
    const arr = byClassDaySubj.get(key) || [];
    arr.push(cell);
    byClassDaySubj.set(key, arr);
  }
  byClassDaySubj.forEach((cells) => {
    if (cells.length > 1) {
      sameSubjectSameDayCount++;
      const cls = classMap.get(cells[0].classId);
      const subj = subjectMap.get(cells[0].subjectId);
      issues.push({
        id: `SAMESUBJ_${cells[0].classId}_${cells[0].day}_${cells[0].subjectId}`,
        severity: 'warning',
        category: '동일과목중복',
        message: `${cls?.name || ''} ${days[cells[0].day]}요일 '${subj?.shortName || ''}' ${cells.length}회 중복 배정`,
        classId: cells[0].classId,
        teacherId: cells[0].teacherId,
        day: cells[0].day,
        period: cells[0].period,
      });
    }
  });

  // 6. Teacher daily load (> maxDailyHours), 4+ consecutive, and lunch-bridge consecutive
  let over5HoursCount = 0;
  let consecutive4Count = 0;
  let lunchBridgeCount = 0;
  const lunchAfter = project.meta.lunchAfterPeriod || 4; // 0-indexed: periods lunchAfter-1 and lunchAfter

  for (const teacher of project.teachers) {
    if (teacher.isVirtual) continue;
    for (let d = 0; d < days.length; d++) {
      const periods = project.schedule
        .filter((c) => c.teacherId === teacher.id && c.day === d)
        .map((c) => c.period)
        .sort((a, b) => a - b);
      const uniq = Array.from(new Set(periods));
      if (uniq.length > (teacher.maxDailyHours || 5)) {
        over5HoursCount++;
        issues.push({
          id: `OVER5_${teacher.id}_${d}`,
          severity: 'warning',
          category: '일일5시간초과',
          message: `${teacher.name} 교사 ${days[d]}요일 ${uniq.length}시간 배정 (권장 최대 ${teacher.maxDailyHours || 5}시간)`,
          teacherId: teacher.id,
          day: d,
          period: uniq[0],
        });
      }
      // Check 4 consecutive periods
      let run = 1;
      for (let i = 1; i < uniq.length; i++) {
        if (uniq[i] === uniq[i - 1] + 1) {
          run++;
          if (run === 4) {
            consecutive4Count++;
            issues.push({
              id: `CONSEC4_${teacher.id}_${d}_${uniq[i]}`,
              severity: 'warning',
              category: '연속4시간',
              message: `${teacher.name} 교사 ${days[d]}요일 ${uniq[i] - 2}~${uniq[i] + 1}교시 4연강`,
              teacherId: teacher.id,
              day: d,
              period: uniq[i],
            });
          }
        } else {
          run = 1;
        }
      }
      // Lunch bridge (e.g. 4교시 & 5교시)
      if (uniq.includes(lunchAfter - 1) && uniq.includes(lunchAfter)) {
        lunchBridgeCount++;
        issues.push({
          id: `LUNCH_${teacher.id}_${d}`,
          severity: 'info',
          category: '점심전후연강',
          message: `${teacher.name} 교사 ${days[d]}요일 점심 전후(${lunchAfter}·${lunchAfter + 1}교시) 연속 배정`,
          teacherId: teacher.id,
          day: d,
          period: lunchAfter - 1,
        });
      }
    }
  }

  return {
    issues,
    stats: {
      totalRequiredHours,
      assignedHours,
      unassignedHours,
      errorCount: issues.filter((i) => i.severity === 'error').length,
      warningCount: issues.filter((i) => i.severity === 'warning').length,
      sameSubjectSameDayCount,
      over5HoursCount,
      consecutive4Count,
      lunchBridgeCount,
    },
  };
}
