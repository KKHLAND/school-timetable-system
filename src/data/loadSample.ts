import sampleRaw from './sample2026S2.json';
import type { TimetableProject, ScheduleCell } from '../types/timetable';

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
    specialRooms: raw.specialRooms.map((r) => ({ ...r })),
    schedule,
    updatedAt: new Date().toISOString(),
    version: 1,
  };
}
