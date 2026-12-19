export interface TimetableMeta {
  id: string;
  schoolName: string;
  region: string;
  year: number;
  semester: number;
  title: string;
  days: string[]; // ['월', '화', '수', '목', '금']
  dailyPeriodsByGrade: Record<string, number[]>; // { '1': [6,7,6,7,6], ... }
  lunchAfterPeriod: number; // default 4 (점심: 4교시 후)
  bellTimes: string[]; // ['08:20-09:10', ...]
}

export interface SchoolClass {
  id: string; // e.g., '1-1', '1-외12', '3-직업'
  grade: number; // 1 | 2 | 3
  classNo: number;
  name: string; // display name: '101', '외12', '501'
  shortName: string;
  isSpecialClass?: boolean;
  homeroomTeacher: string;
}

export interface Teacher {
  id: string; // e.g., 'T001'
  name: string;
  isVirtual?: boolean; // 가상31 등 공실용 가상교사
  homeroomClassId: string;
  maxDailyHours: number; // 기본 5 (AI_5시간)
  forbiddenSlots: string[]; // 'day-period' e.g. '0-0' (월 1교시 배정금지)
}

export interface Subject {
  id: string; // e.g., 'S001'
  fullName: string; // 나이스 정식과목명
  shortName: string; // 시간표 단축과목명
}

export interface TeachingAssignment {
  id: string; // e.g., 'A0001'
  teacherId: string;
  subjectId: string;
  classId: string;
  hours: number; // 주당 시수
  consecutive: 1 | 2 | 3; // 연속수업 단위 (1=일반, 2=2연강, 3=3연강)
  specialRoomId: string; // 특별실 ID (없으면 '')
  simultaneousGroupId: string; // 동시수업 그룹 ID (없으면 '')
}

export interface SimultaneousGroup {
  id: string;
  name: string;
  grade: number;
  hours: number;
  consecutive?: 1 | 2 | 3; // 동시수업 연속시수 (연속안함=1, 2시간=2, 3시간=3)
  assignmentIds: string[];
}

export interface CoTeachingPair {
  id: string;
  name: string;
  grade: number;
  classId: string;
  subjectId: string;
  primaryAssignmentId: string;
  primaryTeacherId: string;
  secondaryTeacherId: string; // 복수교사 (동일 학급·교시 2인 공동수업)
  hours: number;
}

export interface SpecialRoom {
  id: string;
  name: string;
  capacity: number; // 동시 수용 가능 학급 수 (보통 1, 체육관 2 등)
}

export interface ScheduleCell {
  id: string; // unique cell id
  classId: string;
  day: number; // 0..4 (월~금)
  period: number; // 0..6 (1~7교시)
  teacherId: string;
  subjectId: string;
  assignmentId: string;
  locked?: boolean; // 이동금지 잠금
}

export interface TimetableProject {
  meta: TimetableMeta;
  classes: SchoolClass[];
  teachers: Teacher[];
  subjects: Subject[];
  assignments: TeachingAssignment[];
  simultaneousGroups: SimultaneousGroup[];
  coTeachingPairs?: CoTeachingPair[];
  specialRooms: SpecialRoom[];
  schedule: ScheduleCell[];
  updatedAt: string;
  version: number;
}

export interface SnapshotRecord {
  id: string;
  name: string;
  createdAt: string;
  assignedCount: number;
  unassignedCount: number;
  conflictCount: number;
  schedule: ScheduleCell[];
}

export interface UnassignedUnit {
  assignmentId: string;
  teacherId: string;
  subjectId: string;
  classId: string;
  remainingHours: number;
  totalHours: number;
  simultaneousGroupId: string;
  specialRoomId: string;
  consecutive: 1 | 2 | 3;
}

export interface MoveStep {
  cellId: string;
  fromDay: number;
  fromPeriod: number;
  toDay: number;
  toPeriod: number;
  description: string;
}

export interface MoveEvaluation {
  day: number;
  period: number;
  status: 'current' | 'free' | 'swap1' | 'chain' | 'blocked';
  reason?: string;
  steps?: MoveStep[];
}

export interface DiagnosticIssue {
  id: string;
  severity: 'error' | 'warning' | 'info';
  category:
    | '교사중복'
    | '학급중복'
    | '특별실중복'
    | '배정금지위반'
    | '동시수업불일치'
    | '미배정시수'
    | '동일과목중복'
    | '일일5시간초과'
    | '연속4시간'
    | '점심전후연강';
  message: string;
  teacherId?: string;
  classId?: string;
  day?: number;
  period?: number;
}

export interface SolverProgress {
  running: boolean;
  phase: string;
  percent: number;
  assigned: number;
  total: number;
  logs: string[];
}
