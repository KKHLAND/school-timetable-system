import type {
  TimetableProject,
  ScheduleCell,
  TeachingAssignment,
} from '../types/timetable';
import { analyzeTimetable, getGradeMaxPeriod } from './diagnostics';
import { runComciganAutoSolver, DEFAULT_SOLVER_OPTIONS, type SolverOptions } from './solver';

/**
 * 고교학점제(공통과목 + 개방형 선택과목 혼합) 전용 AI 분석·최적화·자연어 코파일럿 엔진
 * - 100% 브라우저 내장 엔진으로 API 키 없이도 즉시 동작
 * - 선택적으로 Gemini API를 연결해 심층 자연어 분석 및 복합 실행 액션 생성 지원
 */

export interface CreditSystemDiagnosis {
  totalHours: number;
  commonHours: number;
  electiveHours: number;
  commonRatio: number;
  electiveRatio: number;
  blockCount: number;
  bottleneckTeachers: {
    teacherId: string;
    teacherName: string;
    totalHours: number;
    commonHours: number;
    electiveHours: number;
    blockCount: number;
    forbiddenCount: number;
    score: number;
  }[];
  blockConflicts: {
    groupAId: string;
    groupAName: string;
    groupBId: string;
    groupBName: string;
    sharedTeachers: string[];
  }[];
  morningCommonRatio: number; // 공통과목 중 오전(1~4교시) 배치 비율 (%)
  electiveSpreadScore: number; // 선택타임 요일 분산 점수 (0~100)
  overallScore: number; // 종합 품질 점수 (0~100)
}

export interface AICandidatePlan {
  id: string;
  strategyName: string;
  tagline: string;
  project: TimetableProject;
  overallScore: number;
  assigned: number;
  total: number;
  hardErrors: number;
  sameSubjectSameDay: number;
  consecutive4: number;
  lunchBridge: number;
  morningCommonRatio: number;
  electiveSpreadScore: number;
  logs: string[];
}

export interface AIActionResult {
  reply: string;
  updatedProject?: TimetableProject;
  highlights?: string[];
  candidates?: AICandidatePlan[];
}

export function isElectiveAssignment(a: TeachingAssignment): boolean {
  return Boolean(a.simultaneousGroupId);
}

/**
 * 1. 고교학점제 공통/선택 혼합 구조 정밀 진단
 */
export function analyzeCreditSystemStructure(project: TimetableProject): CreditSystemDiagnosis {
  const teacherMap = new Map(project.teachers.map((t) => [t.id, t]));
  const assignMap = new Map(project.assignments.map((a) => [a.id, a]));

  let totalHours = 0;
  let commonHours = 0;
  let electiveHours = 0;

  // Teacher breakdown: common vs elective + number of distinct simultaneous blocks
  const tStats = new Map<
    string,
    { common: number; elective: number; blocks: Set<string> }
  >();

  for (const a of project.assignments) {
    totalHours += a.hours;
    const isElec = isElectiveAssignment(a);
    if (isElec) electiveHours += a.hours;
    else commonHours += a.hours;

    const st = tStats.get(a.teacherId) || { common: 0, elective: 0, blocks: new Set<string>() };
    if (isElec) {
      st.elective += a.hours;
      st.blocks.add(a.simultaneousGroupId);
    } else {
      st.common += a.hours;
    }
    tStats.set(a.teacherId, st);
  }

  // Bottleneck teachers: teachers teaching BOTH common + elective (or many blocks / forbidden slots)
  const bottleneckTeachers = Array.from(tStats.entries())
    .map(([tid, st]) => {
      const t = teacherMap.get(tid);
      if (!t || t.isVirtual) return null;
      const tot = st.common + st.elective;
      const mixedBonus = st.common > 0 && st.elective > 0 ? 25 : 0;
      const score =
        tot * 2 +
        st.blocks.size * 12 +
        mixedBonus +
        t.forbiddenSlots.length * 3;
      return {
        teacherId: tid,
        teacherName: t.name,
        totalHours: tot,
        commonHours: st.common,
        electiveHours: st.elective,
        blockCount: st.blocks.size,
        forbiddenCount: t.forbiddenSlots.length,
        score,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);

  // Pairwise simultaneous block conflicts (shared non-virtual teachers between A~J blocks)
  const groupTeachers = new Map<string, Set<string>>();
  for (const grp of project.simultaneousGroups) {
    const tSet = new Set<string>();
    for (const aid of grp.assignmentIds) {
      const a = assignMap.get(aid);
      if (!a) continue;
      const t = teacherMap.get(a.teacherId);
      if (t && !t.isVirtual) tSet.add(t.name);
    }
    groupTeachers.set(grp.id, tSet);
  }

  const blockConflicts: CreditSystemDiagnosis['blockConflicts'] = [];
  for (let i = 0; i < project.simultaneousGroups.length; i++) {
    for (let j = i + 1; j < project.simultaneousGroups.length; j++) {
      const gA = project.simultaneousGroups[i];
      const gB = project.simultaneousGroups[j];
      const tA = groupTeachers.get(gA.id) || new Set();
      const tB = groupTeachers.get(gB.id) || new Set();
      const shared = Array.from(tA).filter((nm) => tB.has(nm));
      if (shared.length > 0) {
        blockConflicts.push({
          groupAId: gA.id,
          groupAName: gA.name,
          groupBId: gB.id,
          groupBName: gB.name,
          sharedTeachers: shared,
        });
      }
    }
  }
  blockConflicts.sort((a, b) => b.sharedTeachers.length - a.sharedTeachers.length);

  // Morning common ratio (periods 0..3 among scheduled common classes)
  let scheduledCommon = 0;
  let morningCommon = 0;
  for (const c of project.schedule) {
    const a = assignMap.get(c.assignmentId);
    if (a && !isElectiveAssignment(a)) {
      scheduledCommon++;
      if (c.period < (project.meta.lunchAfterPeriod || 4)) morningCommon++;
    }
  }
  const morningCommonRatio =
    scheduledCommon > 0 ? Math.round((morningCommon / scheduledCommon) * 100) : 0;

  // Elective block day-spread score (penalize same simultaneous block appearing twice on the same day)
  let blockSlotTotal = 0;
  let blockDistinctDayTotal = 0;
  for (const grp of project.simultaneousGroups) {
    const memberSet = new Set(grp.assignmentIds);
    const slotSet = new Set<string>();
    const daySet = new Set<number>();
    for (const c of project.schedule) {
      if (memberSet.has(c.assignmentId)) {
        slotSet.add(`${c.day}-${c.period}`);
        daySet.add(c.day);
      }
    }
    blockSlotTotal += slotSet.size;
    blockDistinctDayTotal += daySet.size;
  }
  const electiveSpreadScore =
    blockSlotTotal > 0 ? Math.round((blockDistinctDayTotal / blockSlotTotal) * 100) : 100;

  // Overall Quality Score (0~100)
  const { stats } = analyzeTimetable(project);
  const assignRate = stats.totalRequiredHours > 0 ? stats.assignedHours / stats.totalRequiredHours : 0;
  let overall = Math.round(assignRate * 65 + (electiveSpreadScore / 100) * 15 + (morningCommonRatio / 100) * 10 + 10);
  overall -= stats.errorCount * 15;
  overall -= stats.sameSubjectSameDayCount * 2;
  overall -= stats.over5HoursCount * 3;
  overall -= stats.consecutive4Count * 2;
  overall -= Math.floor(stats.lunchBridgeCount * 0.4);
  overall = Math.max(0, Math.min(100, overall));

  return {
    totalHours,
    commonHours,
    electiveHours,
    commonRatio: totalHours > 0 ? Math.round((commonHours / totalHours) * 100) : 0,
    electiveRatio: totalHours > 0 ? Math.round((electiveHours / totalHours) * 100) : 0,
    blockCount: project.simultaneousGroups.length,
    bottleneckTeachers,
    blockConflicts,
    morningCommonRatio,
    electiveSpreadScore,
    overallScore: overall,
  };
}

/**
 * 2. Step-1 전용: 개방형 선택과목(동시수업 A~J 타임)만 먼저 최적 배치 + 선택적 잠금
 *    (고교학점제 실무 정석: 개방형 선택타임을 먼저 뼈대로 세운 뒤 공통과목을 채움)
 */
export async function anchorElectiveBlocksOnly(
  project: TimetableProject,
  lockAfterPlace = true
): Promise<{ project: TimetableProject; placedBlocks: number; placedCells: number }> {
  // Build a temporary project containing ONLY simultaneous-group assignments
  const simAssignIds = new Set(project.simultaneousGroups.flatMap((g) => g.assignmentIds));
  const elecOnlyProj: TimetableProject = {
    ...project,
    assignments: project.assignments.filter((a) => simAssignIds.has(a.id)),
    schedule: project.schedule.filter((c) => c.locked),
  };

  const res = await runComciganAutoSolver(elecOnlyProj, {
    ...DEFAULT_SOLVER_OPTIONS,
    keepLocked: true,
    optimizePasses: 0,
  });

  const nextSchedule: ScheduleCell[] = res.project.schedule.map((c) =>
    simAssignIds.has(c.assignmentId) && lockAfterPlace ? { ...c, locked: true } : c
  );

  return {
    project: {
      ...project,
      schedule: nextSchedule,
      updatedAt: new Date().toISOString(),
      version: project.version + 1,
    },
    placedBlocks: project.simultaneousGroups.length,
    placedCells: nextSchedule.length,
  };
}

/**
 * 3. 공통과목 오전(1~4교시) 우선 재배치 & 품질 집중 최적화 (선택타임 유지!)
 */
export function polishCommonAndQuality(
  project: TimetableProject,
  options: { preferMorningCommon?: boolean; passes?: number } = {}
): { project: TimetableProject; improvedMoves: number; beforeScore: number; afterScore: number } {
  const beforeScore = analyzeCreditSystemStructure(project).overallScore;
  const preferMorning = options.preferMorningCommon ?? true;
  const passes = options.passes ?? 800;

  const teacherMap = new Map(project.teachers.map((t) => [t.id, t]));
  const classMap = new Map(project.classes.map((c) => [c.id, c]));
  const assignMap = new Map(project.assignments.map((a) => [a.id, a]));
  const roomMap = new Map(project.specialRooms.map((r) => [r.id, r]));
  const subjectMap = new Map(project.subjects.map((s) => [s.id, s]));
  const lunchAfter = project.meta.lunchAfterPeriod || 4;
  const daysCount = project.meta.days.length;

  const schedule = project.schedule.map((c) => ({ ...c }));

  const teacherOcc = new Map<string, ScheduleCell[]>();
  const classOcc = new Map<string, ScheduleCell[]>();
  const roomOcc = new Map<string, ScheduleCell[]>();

  const indexAdd = (c: ScheduleCell) => {
    const tk = `${c.teacherId}|${c.day}|${c.period}`;
    const ck = `${c.classId}|${c.day}|${c.period}`;
    (teacherOcc.get(tk) || (teacherOcc.set(tk, []), teacherOcc.get(tk)!)).push(c);
    (classOcc.get(ck) || (classOcc.set(ck, []), classOcc.get(ck)!)).push(c);
    const rid = assignMap.get(c.assignmentId)?.specialRoomId;
    if (rid) {
      const rk = `${rid}|${c.day}|${c.period}`;
      (roomOcc.get(rk) || (roomOcc.set(rk, []), roomOcc.get(rk)!)).push(c);
    }
  };
  const indexRemove = (c: ScheduleCell) => {
    const tk = `${c.teacherId}|${c.day}|${c.period}`;
    const ck = `${c.classId}|${c.day}|${c.period}`;
    teacherOcc.set(tk, (teacherOcc.get(tk) || []).filter((x) => x !== c));
    classOcc.set(ck, (classOcc.get(ck) || []).filter((x) => x !== c));
    const rid = assignMap.get(c.assignmentId)?.specialRoomId;
    if (rid) {
      const rk = `${rid}|${c.day}|${c.period}`;
      roomOcc.set(rk, (roomOcc.get(rk) || []).filter((x) => x !== c));
    }
  };

  schedule.forEach(indexAdd);

  const canPlace = (a: TeachingAssignment, d: number, p: number): boolean => {
    const cls = classMap.get(a.classId);
    if (p < 0 || p >= getGradeMaxPeriod(project, cls?.grade || 1, d)) return false;
    const t = teacherMap.get(a.teacherId);
    if (t?.forbiddenSlots.includes(`${d}-${p}`)) return false;
    if (!t?.isVirtual && (teacherOcc.get(`${a.teacherId}|${d}|${p}`) || []).length > 0) return false;
    if ((classOcc.get(`${a.classId}|${d}|${p}`) || []).length > 0) return false;
    if (a.specialRoomId) {
      const cap = roomMap.get(a.specialRoomId)?.capacity || 1;
      if ((roomOcc.get(`${a.specialRoomId}|${d}|${p}`) || []).length >= cap) return false;
    }
    return true;
  };

  const penaltyOf = (a: TeachingAssignment, d: number, p: number): number => {
    let pen = 0;
    const t = teacherMap.get(a.teacherId);
    const s = subjectMap.get(a.subjectId);
    // 1. Same subject same day
    for (let pp = 0; pp < 7; pp++) {
      if ((classOcc.get(`${a.classId}|${d}|${pp}`) || []).some((c) => c.subjectId === a.subjectId)) {
        pen += 120;
      }
    }
    // 2. Teacher daily hours, 4 consecutive, lunch bridge
    if (t && !t.isVirtual) {
      const occP = new Set<number>([p]);
      for (let pp = 0; pp < 7; pp++) {
        if ((teacherOcc.get(`${a.teacherId}|${d}|${pp}`) || []).length > 0) occP.add(pp);
      }
      if (occP.size > (t.maxDailyHours || 5)) pen += 140;
      let run = 1;
      for (let pp = p - 1; pp >= 0 && occP.has(pp); pp--) run++;
      for (let pp = p + 1; pp < 7 && occP.has(pp); pp++) run++;
      if (run >= 4) pen += 95;
      else if (run === 3) pen += 12;
      if (occP.has(lunchAfter - 1) && occP.has(lunchAfter)) pen += 35;
    }
    // 3. Morning preference for core common subjects (국어, 수학, 영어, 한국사, 통합사회, 통합과학)
    if (preferMorning && !isElectiveAssignment(a)) {
      const name = `${s?.fullName || ''}${s?.shortName || ''}`;
      const isCore = /국어|수학|영어|문학|미적|화법|독서|통사|통과|국사|한국사/.test(name);
      if (p >= lunchAfter) pen += isCore ? 18 : 6;
    }
    return pen;
  };

  const movable = schedule.filter((c) => {
    const a = assignMap.get(c.assignmentId);
    return !c.locked && a && !a.simultaneousGroupId && a.consecutive === 1;
  });

  let improvedMoves = 0;
  for (let iter = 0; iter < passes && movable.length > 0; iter++) {
    const cell = movable[Math.floor(Math.random() * movable.length)];
    const a = assignMap.get(cell.assignmentId);
    if (!a) continue;

    const oldD = cell.day;
    const oldP = cell.period;
    indexRemove(cell);
    const oldPen = penaltyOf(a, oldD, oldP);

    let bestD = oldD;
    let bestP = oldP;
    let bestPen = oldPen;

    // Try direct move to free slot
    for (let d = 0; d < daysCount; d++) {
      for (let p = 0; p < 7; p++) {
        if (d === oldD && p === oldP) continue;
        if (!canPlace(a, d, p)) continue;
        const pen = penaltyOf(a, d, p);
        if (pen + 2 < bestPen) {
          bestPen = pen;
          bestD = d;
          bestP = p;
        }
      }
    }

    if (bestD !== oldD || bestP !== oldP) {
      cell.day = bestD;
      cell.period = bestP;
      indexAdd(cell);
      improvedMoves++;
      continue;
    }

    // Also try 1:1 same-class swap with another movable common lesson in the same class!
    let swapped = false;
    for (let d = 0; d < daysCount && !swapped; d++) {
      for (let p = 0; p < 7 && !swapped; p++) {
        if (d === oldD && p === oldP) continue;
        const occ = classOcc.get(`${a.classId}|${d}|${p}`) || [];
        if (occ.length !== 1) continue;
        const other = occ[0];
        const oa = assignMap.get(other.assignmentId);
        if (!oa || other.locked || oa.simultaneousGroupId || oa.consecutive > 1) continue;

        indexRemove(other);
        const otherOldPen = penaltyOf(oa, d, p);
        if (canPlace(a, d, p) && canPlace(oa, oldD, oldP)) {
          const newPenA = penaltyOf(a, d, p);
          const newPenB = penaltyOf(oa, oldD, oldP);
          if (newPenA + newPenB + 3 < oldPen + otherOldPen) {
            cell.day = d;
            cell.period = p;
            other.day = oldD;
            other.period = oldP;
            indexAdd(cell);
            indexAdd(other);
            improvedMoves++;
            swapped = true;
            break;
          }
        }
        indexAdd(other);
      }
    }

    if (!swapped) {
      cell.day = oldD;
      cell.period = oldP;
      indexAdd(cell);
    }
  }

  const nextProj: TimetableProject = {
    ...project,
    schedule,
    updatedAt: new Date().toISOString(),
    version: project.version + 1,
  };
  const afterScore = analyzeCreditSystemStructure(nextProj).overallScore;
  return { project: nextProj, improvedMoves, beforeScore, afterScore };
}

/**
 * 4. AI 다중 후보안(3가지 고교학점제 특화 전략) 동시 생성 및 점수 비교
 */
export async function generateCreditSystemCandidates(
  project: TimetableProject,
  onStep?: (msg: string) => void
): Promise<AICandidatePlan[]> {
  const strategies: {
    id: string;
    name: string;
    tagline: string;
    solverOpts: SolverOptions;
    preferMorning: boolean;
    polishPasses: number;
  }[] = [
    {
      id: 'balanced',
      name: '안 1 · 균형 최적화 (권장)',
      tagline: '개방형 선택타임 분산 + 공통과목 오전 우선 + 교사 시수 균등',
      solverOpts: {
        keepLocked: true,
        avoidSameSubjectSameDay: true,
        avoidLunchBridge: true,
        respectMaxDailyHours: true,
        optimizePasses: 450,
      },
      preferMorning: true,
      polishPasses: 700,
    },
    {
      id: 'morning-core',
      name: '안 2 · 공통과목 오전 집중형',
      tagline: '국·영·수 등 주요 공통과목을 1~4교시 오전으로 최대한 끌어올림',
      solverOpts: {
        keepLocked: true,
        avoidSameSubjectSameDay: true,
        avoidLunchBridge: false,
        respectMaxDailyHours: true,
        optimizePasses: 300,
      },
      preferMorning: true,
      polishPasses: 1100,
    },
    {
      id: 'teacher-wellbeing',
      name: '안 3 · 교사 피로도 최소화형',
      tagline: '4연강·점심 전후 연강·일일 5시간 초과를 최우선으로 억제',
      solverOpts: {
        keepLocked: true,
        avoidSameSubjectSameDay: true,
        avoidLunchBridge: true,
        respectMaxDailyHours: true,
        optimizePasses: 700,
      },
      preferMorning: false,
      polishPasses: 900,
    },
  ];

  const results: AICandidatePlan[] = [];

  for (let i = 0; i < strategies.length; i++) {
    const st = strategies[i];
    onStep?.(`[${i + 1}/3] ${st.name} 생성 및 최적화 중...`);
    const solved = await runComciganAutoSolver(project, st.solverOpts);
    const polished = polishCommonAndQuality(solved.project, {
      preferMorningCommon: st.preferMorning,
      passes: st.polishPasses,
    });
    const diag = analyzeTimetable(polished.project);
    const csDiag = analyzeCreditSystemStructure(polished.project);

    results.push({
      id: st.id,
      strategyName: st.name,
      tagline: st.tagline,
      project: polished.project,
      overallScore: csDiag.overallScore,
      assigned: diag.stats.assignedHours,
      total: diag.stats.totalRequiredHours,
      hardErrors: diag.stats.errorCount,
      sameSubjectSameDay: diag.stats.sameSubjectSameDayCount,
      consecutive4: diag.stats.consecutive4Count,
      lunchBridge: diag.stats.lunchBridgeCount,
      morningCommonRatio: csDiag.morningCommonRatio,
      electiveSpreadScore: csDiag.electiveSpreadScore,
      logs: [
        ...solved.logs,
        `고교학점제 정밀 폴리싱: ${polished.improvedMoves}건 개선 (종합 ${csDiag.overallScore}점)`,
      ],
    });
  }

  return results.sort((a, b) => b.overallScore - a.overallScore);
}

/**
 * 5. 한국어 자연어 명령 해석 & 즉시 실행 (+ 선택적 Gemini API 심층 상담)
 */
export async function executeAINaturalCommand(
  project: TimetableProject,
  prompt: string,
  geminiApiKey?: string
): Promise<AIActionResult> {
  const q = prompt.trim();
  const dayNames = ['월', '화', '수', '목', '금'];

  // Pattern A: 후보안 3개 생성 / 비교
  if (/후보|비교|3개|여러\s*안|추천안/.test(q)) {
    const candidates = await generateCreditSystemCandidates(project);
    const best = candidates[0];
    return {
      reply: `고교학점제 특화 3가지 전략으로 완성 시간표 후보안을 생성했습니다!\n최고 점수: **${best.strategyName}** (종합 ${best.overallScore}점 · 배정 ${best.assigned}/${best.total} · 충돌 ${best.hardErrors}건 · 공통 오전비율 ${best.morningCommonRatio}%)\n아래 카드에서 원하는 안을 클릭해 즉시 적용하세요.`,
      candidates,
    };
  }

  // Pattern B: 선택과목(타임블록) 먼저 배치 / 앵커링
  if (/선택.*먼저|타임.*먼저|선택.*배정|선택.*고정|앵커/.test(q)) {
    const res = await anchorElectiveBlocksOnly(project, true);
    return {
      reply: `개방형 선택과목(동시수업 ${res.placedBlocks}개 타임블록, 총 ${res.placedCells}시수)을 충돌 없이 우선 배치하고 자동 잠금(🔒)했습니다!\n이제 **'미배정만 채우기'**를 누르면 선택타임 뼈대를 유지한 채 공통과목이 자동으로 채워집니다.`,
      updatedProject: res.project,
    };
  }

  // Pattern C: 선택타임 전체 잠금 / 해제
  if (/선택.*잠금|타임.*잠금/.test(q)) {
    const unlock = /해제|풀/.test(q);
    const simIds = new Set(project.simultaneousGroups.flatMap((g) => g.assignmentIds));
    let count = 0;
    const nextSchedule = project.schedule.map((c) => {
      if (simIds.has(c.assignmentId)) {
        count++;
        return { ...c, locked: !unlock };
      }
      return c;
    });
    return {
      reply: unlock
        ? `선택과목(동시수업) ${count}개 수업의 이동금지 잠금을 해제했습니다.`
        : `선택과목(동시수업) ${count}개 수업을 이동금지 잠금(🔒)으로 고정했습니다. 이제 공통과목만 재배정해도 선택타임은 움직이지 않습니다.`,
      updatedProject: {
        ...project,
        schedule: nextSchedule,
        updatedAt: new Date().toISOString(),
        version: project.version + 1,
      },
    };
  }

  // Pattern D: 교사 배정금지 지정/해제 (e.g. "전성진 수요일 금지", "심상민 금요일 오후 비워줘", "이명진 화요일 1교시 금지")
  const matchedTeacher = project.teachers.find((t) => !t.isVirtual && q.includes(t.name));
  if (matchedTeacher && /금지|비워|빼|제외|안\s*되|출근/.test(q)) {
    const isUnforbid = /해제|취소|풀/.test(q);
    const mentionedDays = dayNames
      .map((d, idx) => (q.includes(d) ? idx : -1))
      .filter((i) => i !== -1);
    const periodMatches = Array.from(q.matchAll(/([1-7])\s*교시/g)).map((m) => Number(m[1]) - 1);
    const isAfternoon = /오후/.test(q);
    const isMorning = /오전/.test(q);
    const onlyDays = /만\s*(출근|배정|가능|허용)/.test(q);

    let targetDays = mentionedDays.length > 0 ? mentionedDays : [0, 1, 2, 3, 4];
    if (onlyDays && mentionedDays.length > 0) {
      // "화요일만 출근" -> forbid all OTHER days!
      targetDays = [0, 1, 2, 3, 4].filter((d) => !mentionedDays.includes(d));
    }

    let targetPeriods = [0, 1, 2, 3, 4, 5, 6];
    if (periodMatches.length > 0) targetPeriods = periodMatches;
    else if (isAfternoon) targetPeriods = [4, 5, 6];
    else if (isMorning) targetPeriods = [0, 1, 2, 3];

    const slotKeys = new Set<string>();
    targetDays.forEach((d) => targetPeriods.forEach((p) => slotKeys.add(`${d}-${p}`)));

    const nextTeachers = project.teachers.map((t) => {
      if (t.id !== matchedTeacher.id) return t;
      if (isUnforbid) {
        return { ...t, forbiddenSlots: t.forbiddenSlots.filter((k) => !slotKeys.has(k)) };
      }
      return {
        ...t,
        forbiddenSlots: Array.from(new Set([...t.forbiddenSlots, ...slotKeys])),
      };
    });

    // Also unassign any existing cells of that teacher on newly forbidden slots (if not unforbid)
    let removedCount = 0;
    const nextSchedule = isUnforbid
      ? project.schedule
      : project.schedule.filter((c) => {
          if (c.teacherId === matchedTeacher.id && slotKeys.has(`${c.day}-${c.period}`)) {
            removedCount++;
            return false;
          }
          return true;
        });

    const dayLabel = targetDays.map((d) => `${dayNames[d]}요일`).join(', ');
    return {
      reply: `${matchedTeacher.name} 교사의 **${dayLabel}** (${targetPeriods.map((p) => p + 1).join(',')}교시) 배정금지를 ${
        isUnforbid ? '해제' : '적용'
      }했습니다.${
        removedCount > 0
          ? `\n기존 금지 교시에 있던 ${removedCount}개 수업을 미배정으로 이동했으니 **'미배정만 채우기'**를 눌러 자동 재배치하세요.`
          : ''
      }`,
      updatedProject: {
        ...project,
        teachers: nextTeachers,
        schedule: nextSchedule,
        updatedAt: new Date().toISOString(),
        version: project.version + 1,
      },
    };
  }

  // Pattern E: 미배정 해결
  if (/미배정|빈\s*시수|남은\s*시수|채워/.test(q)) {
    const res = await runComciganAutoSolver(project, {
      ...DEFAULT_SOLVER_OPTIONS,
      keepExisting: true,
      optimizePasses: 200,
    });
    return {
      reply: `기존 배정을 유지한 채 미배정 해결 엔진을 실행했습니다!\n결과: **${res.assigned}/${res.total}시수 배정** (잔여 미배정 ${res.total - res.assigned}시간).`,
      updatedProject: res.project,
    };
  }

  // Pattern F: 공통과목 오전 배치 / 점심 전후 연강 / 동일과목 중복 최적화
  if (/오전|점심|연강|중복|최적화|다듬|개선/.test(q)) {
    const preferMorning = /오전|공통|주요/.test(q) || !/점심|연강/.test(q);
    const res = polishCommonAndQuality(project, {
      preferMorningCommon: preferMorning,
      passes: 1000,
    });
    const diag = analyzeTimetable(res.project);
    const cs = analyzeCreditSystemStructure(res.project);
    return {
      reply: `선택타임(동시수업)을 유지한 채 공통과목·품질 집중 최적화를 실행했습니다!\n- 이동/맞교환 개선: **${res.improvedMoves}회**\n- 종합 품질 점수: **${res.beforeScore}점 → ${res.afterScore}점**\n- 동일과목 중복: ${diag.stats.sameSubjectSameDayCount}건 · 4연강: ${diag.stats.consecutive4Count}건 · 점심전후 연강: ${diag.stats.lunchBridgeCount}건 · 공통 오전비율: ${cs.morningCommonRatio}%`,
      updatedProject: res.project,
    };
  }

  // Pattern G: If Gemini API key is configured, query Gemini 2.5 Flash with rich timetable context!
  if (geminiApiKey && geminiApiKey.trim()) {
    try {
      const diag = analyzeCreditSystemStructure(project);
      const tDiag = analyzeTimetable(project);
      const contextSummary = {
        school: project.meta.schoolName,
        year: project.meta.year,
        semester: project.meta.semester,
        classes: project.classes.length,
        teachers: project.teachers.length,
        commonHours: diag.commonHours,
        electiveHours: diag.electiveHours,
        simultaneousBlocks: project.simultaneousGroups.map((g) => ({
          name: g.name,
          grade: g.grade,
          hours: g.hours,
          members: g.assignmentIds.length,
        })),
        topBottleneckTeachers: diag.bottleneckTeachers.slice(0, 5),
        topBlockConflicts: diag.blockConflicts.slice(0, 8),
        stats: tDiag.stats,
        overallScore: diag.overallScore,
      };

      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
          geminiApiKey.trim()
        )}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: `당신은 대한민국 고등학교 고교학점제 시간표 작성 전문가입니다. 아래 현재 학교 시간표 현황 데이터를 바탕으로 교사의 질문에 구체적이고 실무적으로 5줄 이내로 답변하고, 앱에서 바로 실행할 수 있는 구체적 전략을 제안하세요.\n\n[현재 시간표 데이터]\n${JSON.stringify(
                      contextSummary
                    )}\n\n[교사 질문]\n${q}`,
                  },
                ],
              },
            ],
          }),
        }
      );
      if (resp.ok) {
        const json = await resp.json();
        const text =
          json?.candidates?.[0]?.content?.parts?.[0]?.text ||
          'Gemini 응답을 해석하지 못했습니다.';
        return { reply: `[Gemini 2.5 Flash 분석]\n${text}` };
      }
    } catch (e) {
      console.warn('Gemini API error:', e);
    }
  }

  // Default: Return tailored built-in 고교학점제 AI diagnosis & actionable advice
  const diag = analyzeCreditSystemStructure(project);
  const topBot = diag.bottleneckTeachers
    .slice(0, 3)
    .map((t) => `${t.teacherName}(공통${t.commonHours}+선택${t.electiveHours}h)`)
    .join(', ');
  const topConf = diag.blockConflicts
    .slice(0, 2)
    .map((c) => `${c.groupAName}↔${c.groupBName}(겹침:${c.sharedTeachers.join(',')})`)
    .join(' / ');

  return {
    reply: `현재 시간표 AI 진단 결과 (종합 **${diag.overallScore}점**):\n- **공통 ${diag.commonRatio}% (${diag.commonHours}h)** vs **개방형 선택 ${diag.electiveRatio}% (${diag.electiveHours}h)** 혼합 구조\n- **핵심 병목 교사(공통+선택 겸임)**: ${topBot || '없음'}\n- **선택타임 교사 겹침 주의**: ${topConf || '없음'}\n\n💡 바로 실행해 볼 명령 예시:\n• "후보안 3개 만들어서 비교해 줘"\n• "선택과목 타임 먼저 배정하고 잠금해 줘"\n• "공통과목 오전에 우선 배치하고 연강 줄여 줘"\n• "전성진 화요일만 출근하도록 금지 설정해 줘"`,
  };
}
