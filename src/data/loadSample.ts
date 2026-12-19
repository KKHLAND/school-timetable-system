import sampleRaw from './sample2026S2.json';
import type { TimetableProject, ScheduleCell, SchoolClass } from '../types/timetable';

interface RawSample extends Omit<TimetableProject, 'schedule' | 'updatedAt' | 'version'> {
  referenceSchedule: Omit<ScheduleCell, 'id'>[];
}

const raw = sampleRaw as unknown as RawSample;

export function createSample2026S2Project(includeReferenceSchedule: boolean): TimetableProject {
  const schedule: ScheduleCell[] = includeReferenceSchedule
    ? raw.referenceSchedule.map((c, idx) => ({
        ...c,
        id: `REF_${idx}_${c.classId}_${c.day}_${c.period}`,
      }))
    : [];

  return {
    meta: { ...raw.meta },
    classes: raw.classes.map((c) => ({ ...c })),
    teachers: raw.teachers.map((t) => ({ ...t, forbiddenSlots: [...t.forbiddenSlots] })),
    subjects: raw.subjects.map((s) => ({ ...s })),
    assignments: raw.assignments.map((a) => ({ ...a })),
    simultaneousGroups: raw.simultaneousGroups.map((g) => ({
      ...g,
      assignmentIds: [...g.assignmentIds],
    })),
    coTeachingPairs: [],
    specialRooms: raw.specialRooms.map((r) => ({ ...r })),
    schedule,
    updatedAt: new Date().toISOString(),
    version: 1,
  };
}

/**
 * Creates a completely clean blank project for starting from scratch
 * or connecting an external data-collection app.
 */
export function createEmptyProject(options?: {
  schoolName?: string;
  year?: number;
  semester?: number;
  gradeClassCounts?: [number, number, number];
}): TimetableProject {
  const schoolName = options?.schoolName?.trim() || '원묵고등학교';
  const year = options?.year || 2027;
  const semester = options?.semester || 1;
  const counts = options?.gradeClassCounts || [8, 8, 8];

  const classes: SchoolClass[] = [];
  counts.forEach((cnt, idx) => {
    const grade = idx + 1;
    for (let c = 1; c <= Math.max(0, Math.min(20, cnt)); c++) {
      classes.push({
        id: `${grade}-${c}`,
        grade,
        classNo: c,
        name: c < 10 ? `${grade}0${c}` : `${grade}${c}`,
        shortName: String(c),
        isSpecialClass: false,
        homeroomTeacher: '',
      });
    }
  });

  return {
    meta: {
      id: `new_${year}_${semester}_${Date.now().toString(36)}`,
      schoolName,
      region: '서울',
      year,
      semester,
      title: `${year}학년도 ${semester}학기 주간시간표`,
      days: ['월', '화', '수', '목', '금'],
      dailyPeriodsByGrade: {
        '1': [6, 7, 6, 7, 6],
        '2': [6, 7, 6, 7, 6],
        '3': [6, 7, 6, 7, 6],
      },
      lunchAfterPeriod: 4,
      bellTimes: [
        '08:20-09:10',
        '09:20-10:10',
        '10:20-11:10',
        '11:20-12:10',
        '13:10-14:00',
        '14:10-15:00',
        '15:10-16:00',
      ],
    },
    classes,
    teachers: [],
    subjects: [],
    assignments: [],
    simultaneousGroups: [],
    coTeachingPairs: [],
    specialRooms: [
      { id: 'RM01', name: '외국어실', capacity: 1 },
      { id: 'RM02', name: '음악실', capacity: 1 },
      { id: 'RM03', name: '미술실', capacity: 1 },
      { id: 'RM04', name: '과학실', capacity: 1 },
      { id: 'RM05', name: '체육관', capacity: 2 },
    ],
    schedule: [],
    updatedAt: new Date().toISOString(),
    version: 1,
  };
}

/**
 * Validates and normalizes JSON imported from an external data-collection app.
 */
export function parseProjectJson(rawText: string): TimetableProject {
  const parsed = JSON.parse(rawText);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('올바른 JSON 객체 형식이 아닙니다.');
  }
  const base = createEmptyProject();
  const meta = {
    ...base.meta,
    ...(parsed.meta || {}),
    id: parsed.meta?.id || `ext_${Date.now().toString(36)}`,
    days: Array.isArray(parsed.meta?.days) && parsed.meta.days.length > 0 ? parsed.meta.days : base.meta.days,
    dailyPeriodsByGrade: parsed.meta?.dailyPeriodsByGrade || base.meta.dailyPeriodsByGrade,
    bellTimes: Array.isArray(parsed.meta?.bellTimes) ? parsed.meta.bellTimes : base.meta.bellTimes,
  };

  return {
    meta,
    classes: Array.isArray(parsed.classes) ? parsed.classes : base.classes,
    teachers: Array.isArray(parsed.teachers)
      ? parsed.teachers.map((t: Record<string, unknown>, i: number) => ({
          id: String(t.id || `T${String(i + 1).padStart(3, '0')}`),
          name: String(t.name || `교사${i + 1}`),
          isVirtual: Boolean(t.isVirtual),
          homeroomClassId: String(t.homeroomClassId || ''),
          maxDailyHours: Number(t.maxDailyHours) || 5,
          forbiddenSlots: Array.isArray(t.forbiddenSlots) ? (t.forbiddenSlots as string[]) : [],
        }))
      : [],
    subjects: Array.isArray(parsed.subjects) ? parsed.subjects : [],
    assignments: Array.isArray(parsed.assignments)
      ? parsed.assignments.map((a: Record<string, unknown>, i: number) => ({
          id: String(a.id || `A${String(i + 1).padStart(4, '0')}`),
          teacherId: String(a.teacherId || ''),
          subjectId: String(a.subjectId || ''),
          classId: String(a.classId || ''),
          hours: Number(a.hours) || 1,
          consecutive: ([1, 2, 3].includes(Number(a.consecutive)) ? Number(a.consecutive) : 1) as 1 | 2 | 3,
          specialRoomId: String(a.specialRoomId || ''),
          simultaneousGroupId: String(a.simultaneousGroupId || ''),
        }))
      : [],
    simultaneousGroups: Array.isArray(parsed.simultaneousGroups) ? parsed.simultaneousGroups : [],
    coTeachingPairs: Array.isArray(parsed.coTeachingPairs) ? parsed.coTeachingPairs : [],
    specialRooms: Array.isArray(parsed.specialRooms) ? parsed.specialRooms : base.specialRooms,
    schedule: Array.isArray(parsed.schedule) ? parsed.schedule : [],
    updatedAt: new Date().toISOString(),
    version: Number(parsed.version) || 1,
  };
}

export function downloadProjectJson(project: TimetableProject, fileName?: string): void {
  const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download =
    fileName ||
    `${project.meta.schoolName}_${project.meta.year}_${project.meta.semester}학기_시간표데이터.json`;
  a.click();
  URL.revokeObjectURL(url);
}
