import React, { useState, useMemo } from 'react';
import { Grid3X3, Users, Layers, Search } from 'lucide-react';
import type { TimetableProject } from '../types/timetable';
import { getMaxPeriodsForDay } from '../engine/diagnostics';

interface Props {
  project: TimetableProject;
  onJumpToEditor: (teacherId?: string, classId?: string) => void;
}

type ViewMode = 'all-classes' | 'weekly-teachers' | 'credit-blocks';

export const MasterViews: React.FC<Props> = ({ project, onJumpToEditor }) => {
  const [mode, setMode] = useState<ViewMode>('all-classes');
  const [gradeFilter, setGradeFilter] = useState<number | 'all'>('all');
  const [highlightQuery, setHighlightQuery] = useState('');

  const teacherMap = useMemo(() => new Map(project.teachers.map((t) => [t.id, t])), [project.teachers]);
  const subjectMap = useMemo(() => new Map(project.subjects.map((s) => [s.id, s])), [project.subjects]);
  const classMap = useMemo(() => new Map(project.classes.map((c) => [c.id, c])), [project.classes]);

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

  const classCellMap = useMemo(() => {
    const m = new Map<string, { subj: string; teacher: string; teacherId: string }[]>();
    project.schedule.forEach((c) => {
      const k = `${c.classId}|${c.day}|${c.period}`;
      const arr = m.get(k) || [];
      arr.push({
        subj: subjectMap.get(c.subjectId)?.shortName || '',
        teacher: teacherMap.get(c.teacherId)?.name || '',
        teacherId: c.teacherId,
      });
      m.set(k, arr);
    });
    return m;
  }, [project.schedule, subjectMap, teacherMap]);

  const teacherCellMap = useMemo(() => {
    const m = new Map<string, { cls: string; subj: string; classId: string }[]>();
    project.schedule.forEach((c) => {
      const k = `${c.teacherId}|${c.day}|${c.period}`;
      const arr = m.get(k) || [];
      arr.push({
        cls: classMap.get(c.classId)?.name || c.classId,
        subj: subjectMap.get(c.subjectId)?.shortName || '',
        classId: c.classId,
      });
      m.set(k, arr);
    });
    return m;
  }, [project.schedule, classMap, subjectMap]);

  const filteredClasses = useMemo(
    () => project.classes.filter((c) => gradeFilter === 'all' || c.grade === gradeFilter),
    [project.classes, gradeFilter]
  );

  const q = highlightQuery.trim();

  return (
    <div className="flex flex-col h-full bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      {/* Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 bg-slate-50">
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setMode('all-classes')}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-sm font-semibold transition ${
              mode === 'all-classes' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-200'
            }`}
          >
            <Grid3X3 className="w-4 h-4" /> 전체시간표 (학급별)
          </button>
          <button
            onClick={() => setMode('weekly-teachers')}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-sm font-semibold transition ${
              mode === 'weekly-teachers' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-200'
            }`}
          >
            <Users className="w-4 h-4" /> 주간시간표 (교사별)
          </button>
          <button
            onClick={() => setMode('credit-blocks')}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-sm font-semibold transition ${
              mode === 'credit-blocks' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-200'
            }`}
          >
            <Layers className="w-4 h-4" /> 타임시간표 (동시수업)
          </button>
        </div>

        <div className="flex items-center gap-2">
          {mode === 'all-classes' && (
            <div className="flex items-center bg-white border border-slate-300 rounded-lg p-0.5 text-xs">
              {(['all', 1, 2, 3] as const).map((g) => (
                <button
                  key={String(g)}
                  onClick={() => setGradeFilter(g)}
                  className={`px-2.5 py-1 rounded-md font-semibold ${
                    gradeFilter === g ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {g === 'all' ? '전학년' : `${g}학년`}
                </button>
              ))}
            </div>
          )}
          <div className="relative w-52">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              value={highlightQuery}
              onChange={(e) => setHighlightQuery(e.target.value)}
              placeholder="교사·과목 하이라이트..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
            />
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-auto">
        {mode === 'all-classes' && (
          <table className="w-full text-[11px] border-collapse">
            <thead className="sticky top-0 z-20 bg-slate-100 text-slate-700">
              <tr>
                <th
                  rowSpan={2}
                  className="sticky left-0 z-30 bg-slate-200 border-b border-r border-slate-300 px-2.5 py-2 min-w-[68px]"
                >
                  학급
                </th>
                {project.meta.days.map((dName, dIdx) => (
                  <th
                    key={dName}
                    colSpan={getMaxPeriodsForDay(project, dIdx)}
                    className={`border-b border-r border-slate-300 py-1.5 font-bold ${
                      dIdx % 2 === 0 ? 'bg-slate-100' : 'bg-indigo-50/70'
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
                    className={`border-b border-r border-slate-300 py-1 min-w-[54px] font-medium ${
                      sc.day % 2 === 0 ? 'bg-slate-50' : 'bg-indigo-50/40'
                    }`}
                  >
                    {sc.period + 1}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredClasses.map((cls) => (
                <tr key={cls.id} className="hover:bg-slate-50/80">
                  <td className="sticky left-0 z-10 bg-slate-50 border-b border-r border-slate-300 px-2 py-1.5 font-bold text-center text-slate-800 whitespace-nowrap">
                    {cls.name}
                  </td>
                  {slotCols.map((sc, i) => {
                    const items = classCellMap.get(`${cls.id}|${sc.day}|${sc.period}`);
                    const first = items?.[0];
                    const matched =
                      q &&
                      first &&
                      (first.subj.includes(q) || first.teacher.includes(q));
                    return (
                      <td
                        key={i}
                        onClick={() => first && onJumpToEditor(first.teacherId, cls.id)}
                        className={`border-b border-r border-slate-200 px-1 py-1 text-center leading-tight cursor-pointer transition ${
                          matched
                            ? 'bg-amber-200 font-bold ring-1 ring-inset ring-amber-500'
                            : items && items.length > 1
                            ? 'bg-rose-100'
                            : sc.day % 2 === 1
                            ? 'bg-indigo-50/15'
                            : 'bg-white'
                        }`}
                      >
                        {first ? (
                          <>
                            <div className="font-semibold text-slate-900 truncate max-w-[56px] mx-auto">
                              {first.subj}
                            </div>
                            <div className="text-[10px] text-slate-500 truncate max-w-[56px] mx-auto">
                              {first.teacher}
                            </div>
                          </>
                        ) : null}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {mode === 'weekly-teachers' && (
          <table className="w-full text-[11px] border-collapse">
            <thead className="sticky top-0 z-20 bg-slate-100 text-slate-700">
              <tr>
                <th
                  rowSpan={2}
                  className="sticky left-0 z-30 bg-slate-200 border-b border-r border-slate-300 px-2.5 py-2 min-w-[82px]"
                >
                  교사명
                </th>
                {project.meta.days.map((dName, dIdx) => (
                  <th
                    key={dName}
                    colSpan={getMaxPeriodsForDay(project, dIdx)}
                    className={`border-b border-r border-slate-300 py-1.5 font-bold ${
                      dIdx % 2 === 0 ? 'bg-slate-100' : 'bg-indigo-50/70'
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
                    className={`border-b border-r border-slate-300 py-1 min-w-[50px] font-medium ${
                      sc.day % 2 === 0 ? 'bg-slate-50' : 'bg-indigo-50/40'
                    }`}
                  >
                    {sc.period + 1}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {project.teachers
                .filter((t) => !q || t.name.includes(q))
                .map((teacher) => {
                  const totalHrs = project.schedule.filter((c) => c.teacherId === teacher.id).length;
                  return (
                    <tr key={teacher.id} className="hover:bg-slate-50">
                      <td
                        onClick={() => onJumpToEditor(teacher.id)}
                        className="sticky left-0 z-10 bg-slate-50 border-b border-r border-slate-300 px-2 py-1.5 text-center cursor-pointer hover:bg-indigo-50"
                      >
                        <div className="font-bold text-slate-800">{teacher.name}</div>
                        <div className="text-[10px] text-indigo-600 font-semibold">{totalHrs}시간</div>
                      </td>
                      {slotCols.map((sc, i) => {
                        const items = teacherCellMap.get(`${teacher.id}|${sc.day}|${sc.period}`);
                        const first = items?.[0];
                        const isForb = teacher.forbiddenSlots.includes(`${sc.day}-${sc.period}`);
                        return (
                          <td
                            key={i}
                            onClick={() => onJumpToEditor(teacher.id, first?.classId)}
                            className={`border-b border-r border-slate-200 px-1 py-1 text-center leading-tight cursor-pointer ${
                              isForb
                                ? 'bg-amber-100/80'
                                : items && items.length > 1 && !teacher.isVirtual
                                ? 'bg-rose-100'
                                : sc.day % 2 === 1
                                ? 'bg-indigo-50/15'
                                : 'bg-white'
                            }`}
                          >
                            {first ? (
                              <>
                                <div className="font-bold text-slate-800">{first.cls}</div>
                                <div className="text-[10px] text-indigo-700 truncate max-w-[52px] mx-auto">
                                  {first.subj}
                                </div>
                              </>
                            ) : isForb ? (
                              <span className="text-[9px] text-amber-700">금지</span>
                            ) : null}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
            </tbody>
          </table>
        )}

        {mode === 'credit-blocks' && (
          <div className="p-5 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {project.simultaneousGroups.map((grp) => {
                const memberSet = new Set(grp.assignmentIds);
                const slotCounts = new Map<string, number>();
                project.schedule.forEach((c) => {
                  if (memberSet.has(c.assignmentId)) {
                    const k = `${c.day}-${c.period}`;
                    slotCounts.set(k, (slotCounts.get(k) || 0) + 1);
                  }
                });
                const placedSlots = Array.from(slotCounts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
                return (
                  <div key={grp.id} className="border border-slate-200 rounded-xl p-4 bg-slate-50/50">
                    <div className="flex items-center justify-between mb-2">
                      <h4 className="font-bold text-sm text-slate-800">{grp.name}</h4>
                      <span className="text-xs px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 font-bold">
                        {placedSlots.length} / {grp.hours}회 배정
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {placedSlots.length === 0 ? (
                        <span className="text-xs text-slate-400">아직 배정되지 않음</span>
                      ) : (
                        placedSlots.map(([slot, cnt]) => {
                          const [d, p] = slot.split('-').map(Number);
                          return (
                            <span
                              key={slot}
                              className="px-2.5 py-1 rounded-lg bg-white border border-indigo-200 text-xs font-bold text-indigo-800 shadow-2xs"
                            >
                              {project.meta.days[d]} {p + 1}교시 ({cnt}학급)
                            </span>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
