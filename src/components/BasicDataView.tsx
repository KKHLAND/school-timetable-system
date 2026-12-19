import React, { useState, useMemo } from 'react';
import {
  Building2,
  Users,
  GraduationCap,
  BookOpen,
  Table2,
  Plus,
  Trash2,
  Search,
  Clock,
} from 'lucide-react';
import type { TimetableProject } from '../types/timetable';

interface Props {
  project: TimetableProject;
  onChange: (next: TimetableProject) => void;
}

type SubTab = 'meta' | 'teachers' | 'classes' | 'subjects' | 'matrix';

export const BasicDataView: React.FC<Props> = ({ project, onChange }) => {
  const [subTab, setSubTab] = useState<SubTab>('meta');
  const [search, setSearch] = useState('');
  const [newTeacherName, setNewTeacherName] = useState('');
  const [newSubjectFull, setNewSubjectFull] = useState('');
  const [newSubjectShort, setNewSubjectShort] = useState('');
  const [matrixGrade, setMatrixGrade] = useState<number>(1);

  const teacherHoursMap = useMemo(() => {
    const m = new Map<string, number>();
    project.assignments.forEach((a) => m.set(a.teacherId, (m.get(a.teacherId) || 0) + a.hours));
    return m;
  }, [project.assignments]);

  const classHoursMap = useMemo(() => {
    const m = new Map<string, number>();
    project.assignments.forEach((a) => m.set(a.classId, (m.get(a.classId) || 0) + a.hours));
    return m;
  }, [project.assignments]);

  const subjectHoursMap = useMemo(() => {
    const m = new Map<string, number>();
    project.assignments.forEach((a) => m.set(a.subjectId, (m.get(a.subjectId) || 0) + a.hours));
    return m;
  }, [project.assignments]);

  const updateMeta = (patch: Partial<TimetableProject['meta']>) => {
    onChange({
      ...project,
      meta: { ...project.meta, ...patch },
      updatedAt: new Date().toISOString(),
    });
  };

  const updateDailyPeriod = (grade: string, dayIdx: number, val: number) => {
    const cur = [...(project.meta.dailyPeriodsByGrade[grade] || [6, 7, 6, 7, 6])];
    cur[dayIdx] = Math.max(1, Math.min(8, val));
    updateMeta({
      dailyPeriodsByGrade: { ...project.meta.dailyPeriodsByGrade, [grade]: cur },
    });
  };

  const addTeacher = () => {
    const name = newTeacherName.trim();
    if (!name) return;
    const id = `T${String(project.teachers.length + 1).padStart(3, '0')}_${Date.now().toString(36).slice(-3)}`;
    onChange({
      ...project,
      teachers: [
        ...project.teachers,
        { id, name, isVirtual: name.startsWith('가상'), homeroomClassId: '', maxDailyHours: 5, forbiddenSlots: [] },
      ],
      updatedAt: new Date().toISOString(),
    });
    setNewTeacherName('');
  };

  const deleteTeacher = (tid: string) => {
    onChange({
      ...project,
      teachers: project.teachers.filter((t) => t.id !== tid),
      assignments: project.assignments.filter((a) => a.teacherId !== tid),
      schedule: project.schedule.filter((c) => c.teacherId !== tid),
      updatedAt: new Date().toISOString(),
    });
  };

  const addSubject = () => {
    const fullName = newSubjectFull.trim();
    const shortName = (newSubjectShort.trim() || fullName).slice(0, 8);
    if (!fullName) return;
    const id = `S${String(project.subjects.length + 1).padStart(3, '0')}_${Date.now().toString(36).slice(-3)}`;
    onChange({
      ...project,
      subjects: [...project.subjects, { id, fullName, shortName }],
      updatedAt: new Date().toISOString(),
    });
    setNewSubjectFull('');
    setNewSubjectShort('');
  };

  const updateMatrixHour = (teacherId: string, subjectId: string, classId: string, newHours: number) => {
    const hrs = Math.max(0, Math.min(12, Math.floor(newHours || 0)));
    const existing = project.assignments.find(
      (a) => a.teacherId === teacherId && a.subjectId === subjectId && a.classId === classId
    );
    let nextAssignments = [...project.assignments];
    if (existing) {
      if (hrs === 0) {
        nextAssignments = nextAssignments.filter((a) => a.id !== existing.id);
      } else {
        nextAssignments = nextAssignments.map((a) =>
          a.id === existing.id ? { ...a, hours: hrs } : a
        );
      }
    } else if (hrs > 0) {
      nextAssignments.push({
        id: `A_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        teacherId,
        subjectId,
        classId,
        hours: hrs,
        consecutive: 1,
        specialRoomId: '',
        simultaneousGroupId: '',
      });
    }
    onChange({ ...project, assignments: nextAssignments, updatedAt: new Date().toISOString() });
  };

  // Group assignments by (teacherId, subjectId) for matrix editor
  const matrixRows = useMemo(() => {
    const gradeClassIds = new Set(project.classes.filter((c) => c.grade === matrixGrade).map((c) => c.id));
    const pairMap = new Map<string, { teacherId: string; subjectId: string; byClass: Record<string, number> }>();
    project.assignments.forEach((a) => {
      if (!gradeClassIds.has(a.classId)) return;
      const key = `${a.teacherId}|${a.subjectId}`;
      const row = pairMap.get(key) || { teacherId: a.teacherId, subjectId: a.subjectId, byClass: {} };
      row.byClass[a.classId] = (row.byClass[a.classId] || 0) + a.hours;
      pairMap.set(key, row);
    });
    const tMap = new Map(project.teachers.map((t) => [t.id, t]));
    const sMap = new Map(project.subjects.map((s) => [s.id, s]));
    return Array.from(pairMap.values())
      .map((r) => ({
        ...r,
        teacherName: tMap.get(r.teacherId)?.name || '',
        subjectShort: sMap.get(r.subjectId)?.shortName || '',
        subjectFull: sMap.get(r.subjectId)?.fullName || '',
      }))
      .filter((r) =>
        !search.trim()
          ? true
          : r.teacherName.includes(search) ||
            r.subjectShort.includes(search) ||
            r.subjectFull.includes(search)
      );
  }, [project, matrixGrade, search]);

  const gradeClasses = useMemo(
    () => project.classes.filter((c) => c.grade === matrixGrade),
    [project.classes, matrixGrade]
  );

  const tabs: { id: SubTab; label: string; icon: React.ReactNode; count?: number }[] = [
    { id: 'meta', label: '기본사항 · 요일별시수', icon: <Building2 className="w-4 h-4" /> },
    { id: 'teachers', label: '교사명 등록부', icon: <Users className="w-4 h-4" />, count: project.teachers.length },
    { id: 'classes', label: '학급 등록부', icon: <GraduationCap className="w-4 h-4" />, count: project.classes.length },
    { id: 'subjects', label: '과목 등록부', icon: <BookOpen className="w-4 h-4" />, count: project.subjects.length },
    { id: 'matrix', label: '교사별 시수표 에디터', icon: <Table2 className="w-4 h-4" />, count: project.assignments.length },
  ];

  return (
    <div className="flex flex-col h-full bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      {/* Sub-navigation */}
      <div className="flex items-center gap-1 px-4 pt-3 pb-2 border-b border-slate-200 bg-slate-50/70 overflow-x-auto">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setSubTab(t.id)}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium transition whitespace-nowrap ${
              subTab === t.id
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-200/70'
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
            {t.count !== undefined && (
              <span
                className={`text-xs px-1.5 py-0.5 rounded-full ${
                  subTab === t.id ? 'bg-indigo-500 text-white' : 'bg-slate-200 text-slate-700'
                }`}
              >
                {t.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-auto p-5">
        {subTab === 'meta' && (
          <div className="max-w-4xl space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">학교명</label>
                <input
                  value={project.meta.schoolName}
                  onChange={(e) => updateMeta({ schoolName: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">시간표 제목</label>
                <input
                  value={project.meta.title}
                  onChange={(e) => updateMeta({ title: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">학년도</label>
                  <input
                    type="number"
                    value={project.meta.year}
                    onChange={(e) => updateMeta({ year: Number(e.target.value) || 2026 })}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">학기</label>
                  <select
                    value={project.meta.semester}
                    onChange={(e) => updateMeta({ semester: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    <option value={1}>1학기</option>
                    <option value={2}>2학기</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">점심시간 (교시 후)</label>
                  <select
                    value={project.meta.lunchAfterPeriod}
                    onChange={(e) => updateMeta({ lunchAfterPeriod: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    <option value={3}>3교시 후</option>
                    <option value={4}>4교시 후</option>
                    <option value={5}>5교시 후</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">지역</label>
                <input
                  value={project.meta.region}
                  onChange={(e) => updateMeta({ region: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            {/* 요일별 학년별 시수 (요일별시수) */}
            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-800">학년별 요일별 시수 설정 (요일별시수)</h3>
                <span className="text-xs text-slate-500">예: 67676 = 월6 화7 수6 목7 금6 (주 32시수)</span>
              </div>
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-4 text-left font-semibold">학년</th>
                    {project.meta.days.map((d) => (
                      <th key={d} className="py-2.5 px-3 text-center font-semibold">{d}요일</th>
                    ))}
                    <th className="py-2.5 px-4 text-center font-semibold bg-indigo-50/50 text-indigo-700">주당 합계</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {['1', '2', '3'].map((g) => {
                    const arr = project.meta.dailyPeriodsByGrade[g] || [6, 7, 6, 7, 6];
                    const total = arr.reduce((a, b) => a + b, 0);
                    return (
                      <tr key={g} className="hover:bg-slate-50/50">
                        <td className="py-2.5 px-4 font-semibold text-slate-800">{g}학년</td>
                        {arr.map((val, dIdx) => (
                          <td key={dIdx} className="py-2 px-2 text-center">
                            <input
                              type="number"
                              min={1}
                              max={8}
                              value={val}
                              onChange={(e) => updateDailyPeriod(g, dIdx, Number(e.target.value))}
                              className="w-16 text-center py-1 border border-slate-300 rounded-md font-medium focus:ring-2 focus:ring-indigo-500"
                            />
                          </td>
                        ))}
                        <td className="py-2.5 px-4 text-center font-bold text-indigo-700 bg-indigo-50/30">
                          {total}시간
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* 일과시간표 (일과시간입력) */}
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <div className="flex items-center gap-2 mb-3">
                <Clock className="w-4 h-4 text-indigo-600" />
                <h3 className="text-sm font-bold text-slate-800">일과시간 설정 (일과시간입력)</h3>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2">
                {project.meta.bellTimes.map((bt, idx) => (
                  <div key={idx} className="bg-slate-50 p-2 rounded-lg border border-slate-200">
                    <div className="text-xs font-bold text-slate-600 mb-1">{idx + 1}교시</div>
                    <input
                      value={bt}
                      onChange={(e) => {
                        const next = [...project.meta.bellTimes];
                        next[idx] = e.target.value;
                        updateMeta({ bellTimes: next });
                      }}
                      className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded font-mono"
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {subTab === 'teachers' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="교사명 검색..."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex items-center gap-2">
                <input
                  value={newTeacherName}
                  onChange={(e) => setNewTeacherName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && addTeacher()}
                  placeholder="새 교사명 입력"
                  className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
                <button
                  onClick={addTeacher}
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-indigo-600 text-white text-sm font-medium rounded-lg hover:bg-indigo-700"
                >
                  <Plus className="w-4 h-4" /> 교사 추가
                </button>
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3 text-center w-14">순</th>
                    <th className="py-2.5 px-4 text-left">교사명</th>
                    <th className="py-2.5 px-3 text-center">구분</th>
                    <th className="py-2.5 px-3 text-center">담임 학급</th>
                    <th className="py-2.5 px-3 text-center">일일 최대시수</th>
                    <th className="py-2.5 px-3 text-center">금지교시</th>
                    <th className="py-2.5 px-3 text-center">총 시수</th>
                    <th className="py-2.5 px-3 text-center w-16">삭제</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {project.teachers
                    .filter((t) => !search.trim() || t.name.includes(search))
                    .map((t, i) => (
                      <tr key={t.id} className="hover:bg-slate-50">
                        <td className="py-2 px-3 text-center text-slate-400">{i + 1}</td>
                        <td className="py-2 px-4 font-semibold text-slate-800">{t.name}</td>
                        <td className="py-2 px-3 text-center">
                          {t.isVirtual ? (
                            <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">가상(공실)</span>
                          ) : (
                            <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">정규/강사</span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-center text-slate-600">{t.homeroomClassId || '-'}</td>
                        <td className="py-2 px-3 text-center">
                          <input
                            type="number"
                            min={1}
                            max={7}
                            value={t.maxDailyHours}
                            onChange={(e) => {
                              const v = Math.max(1, Math.min(7, Number(e.target.value) || 5));
                              onChange({
                                ...project,
                                teachers: project.teachers.map((x) =>
                                  x.id === t.id ? { ...x, maxDailyHours: v } : x
                                ),
                              });
                            }}
                            className="w-14 text-center py-0.5 border border-slate-300 rounded"
                          />
                        </td>
                        <td className="py-2 px-3 text-center text-xs text-amber-700 font-medium">
                          {t.forbiddenSlots.length > 0 ? `${t.forbiddenSlots.length}교시` : '-'}
                        </td>
                        <td className="py-2 px-3 text-center font-bold text-indigo-700">
                          {teacherHoursMap.get(t.id) || 0}
                        </td>
                        <td className="py-2 px-3 text-center">
                          <button
                            onClick={() => deleteTeacher(t.id)}
                            className="p-1 text-slate-400 hover:text-rose-600 rounded"
                            title="교사 삭제"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {subTab === 'classes' && (
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 text-left">학급 ID</th>
                  <th className="py-2.5 px-3 text-center">학년</th>
                  <th className="py-2.5 px-4 text-left">표시 학급명</th>
                  <th className="py-2.5 px-3 text-center">구분</th>
                  <th className="py-2.5 px-4 text-left">담임 교사</th>
                  <th className="py-2.5 px-3 text-center">시수표 합계</th>
                  <th className="py-2.5 px-3 text-center">요일별 기준시수</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {project.classes.map((cls) => {
                  const sum = classHoursMap.get(cls.id) || 0;
                  const target = (project.meta.dailyPeriodsByGrade[String(cls.grade)] || [6, 7, 6, 7, 6]).reduce(
                    (a, b) => a + b,
                    0
                  );
                  const mismatch = !cls.isSpecialClass && sum !== target;
                  return (
                    <tr key={cls.id} className="hover:bg-slate-50">
                      <td className="py-2 px-4 font-mono text-xs text-slate-500">{cls.id}</td>
                      <td className="py-2 px-3 text-center">{cls.grade}학년</td>
                      <td className="py-2 px-4 font-bold text-slate-800">{cls.name}</td>
                      <td className="py-2 px-3 text-center">
                        {cls.isSpecialClass ? (
                          <span className="text-xs px-2 py-0.5 rounded-full bg-violet-50 text-violet-700">이동/선택반</span>
                        ) : (
                          <span className="text-xs px-2 py-0.5 rounded-full bg-blue-50 text-blue-700">일반학급</span>
                        )}
                      </td>
                      <td className="py-2 px-4">
                        <input
                          value={cls.homeroomTeacher}
                          onChange={(e) =>
                            onChange({
                              ...project,
                              classes: project.classes.map((x) =>
                                x.id === cls.id ? { ...x, homeroomTeacher: e.target.value } : x
                              ),
                            })
                          }
                          placeholder="-"
                          className="w-28 px-2 py-1 text-xs border border-slate-200 rounded"
                        />
                      </td>
                      <td className={`py-2 px-3 text-center font-bold ${mismatch ? 'text-amber-600' : 'text-emerald-700'}`}>
                        {sum}시간
                      </td>
                      <td className="py-2 px-3 text-center text-slate-500">{cls.isSpecialClass ? '-' : `${target}시간`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {subTab === 'subjects' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="과목명 검색..."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex items-center gap-2">
                <input
                  value={newSubjectFull}
                  onChange={(e) => setNewSubjectFull(e.target.value)}
                  placeholder="정식과목명 (나이스)"
                  className="px-3 py-2 text-sm border border-slate-300 rounded-lg w-44"
                />
                <input
                  value={newSubjectShort}
                  onChange={(e) => setNewSubjectShort(e.target.value)}
                  placeholder="단축과목명"
                  className="px-3 py-2 text-sm border border-slate-300 rounded-lg w-28"
                />
                <button
                  onClick={addSubject}
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-indigo-600 text-white text-sm font-medium rounded-lg hover:bg-indigo-700"
                >
                  <Plus className="w-4 h-4" /> 과목 추가
                </button>
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3 text-center w-14">순</th>
                    <th className="py-2.5 px-4 text-left">정식과목명 (NEIS)</th>
                    <th className="py-2.5 px-4 text-left">단축과목명</th>
                    <th className="py-2.5 px-3 text-center">총 편성 시수</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {project.subjects
                    .filter(
                      (s) =>
                        !search.trim() ||
                        s.fullName.includes(search) ||
                        s.shortName.includes(search)
                    )
                    .map((s, idx) => (
                      <tr key={s.id} className="hover:bg-slate-50">
                        <td className="py-2 px-3 text-center text-slate-400">{idx + 1}</td>
                        <td className="py-2 px-4 font-medium text-slate-800">{s.fullName}</td>
                        <td className="py-2 px-4">
                          <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 font-semibold text-xs">
                            {s.shortName}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-center font-bold text-slate-700">
                          {subjectHoursMap.get(s.id) || 0}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {subTab === 'matrix' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                {[1, 2, 3].map((g) => (
                  <button
                    key={g}
                    onClick={() => setMatrixGrade(g)}
                    className={`px-3.5 py-1.5 rounded-lg text-sm font-semibold ${
                      matrixGrade === g
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {g}학년 시수표
                  </button>
                ))}
              </div>
              <div className="relative w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="교사 또는 과목 필터..."
                  className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-auto max-h-[600px]">
              <table className="w-full text-xs border-collapse">
                <thead className="bg-slate-100 sticky top-0 z-10 text-slate-700">
                  <tr>
                    <th className="py-2 px-3 text-left border-b border-r border-slate-200 min-w-[120px]">정식과목명</th>
                    <th className="py-2 px-2 text-center border-b border-r border-slate-200 min-w-[70px]">단축</th>
                    <th className="py-2 px-2 text-center border-b border-r border-slate-200 min-w-[80px]">교사명</th>
                    {gradeClasses.map((c) => (
                      <th key={c.id} className="py-2 px-1.5 text-center border-b border-r border-slate-200 min-w-[44px]">
                        {c.shortName}
                      </th>
                    ))}
                    <th className="py-2 px-2 text-center border-b border-slate-200 bg-indigo-50 text-indigo-700">계</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {matrixRows.map((row) => {
                    const rowSum = gradeClasses.reduce((s, c) => s + (row.byClass[c.id] || 0), 0);
                    return (
                      <tr key={`${row.teacherId}|${row.subjectId}`} className="hover:bg-indigo-50/30">
                        <td className="py-1.5 px-3 border-r border-slate-100 text-slate-700 truncate max-w-[150px]">
                          {row.subjectFull}
                        </td>
                        <td className="py-1.5 px-2 border-r border-slate-100 text-center font-semibold text-indigo-700">
                          {row.subjectShort}
                        </td>
                        <td className="py-1.5 px-2 border-r border-slate-100 text-center font-medium text-slate-800">
                          {row.teacherName}
                        </td>
                        {gradeClasses.map((c) => {
                          const v = row.byClass[c.id] || 0;
                          return (
                            <td key={c.id} className="p-0.5 border-r border-slate-100 text-center">
                              <input
                                type="number"
                                min={0}
                                max={10}
                                value={v || ''}
                                onChange={(e) =>
                                  updateMatrixHour(row.teacherId, row.subjectId, c.id, Number(e.target.value))
                                }
                                className={`w-10 text-center py-1 rounded text-xs focus:ring-1 focus:ring-indigo-500 outline-none ${
                                  v > 0 ? 'bg-indigo-50/70 font-bold text-indigo-900' : 'bg-transparent text-slate-400'
                                }`}
                              />
                            </td>
                          );
                        })}
                        <td className="py-1.5 px-2 text-center font-bold bg-indigo-50/40 text-indigo-800">
                          {rowSum}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
