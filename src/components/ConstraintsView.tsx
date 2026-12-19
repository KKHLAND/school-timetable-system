import React, { useState } from 'react';
import {
  Layers,
  Ban,
  DoorOpen,
  Link2,
  Plus,
  Trash2,
} from 'lucide-react';
import type { TimetableProject } from '../types/timetable';

interface Props {
  project: TimetableProject;
  onChange: (next: TimetableProject) => void;
}

type ConstraintTab = 'simultaneous' | 'forbidden' | 'rooms' | 'consecutive';

export const ConstraintsView: React.FC<Props> = ({ project, onChange }) => {
  const [tab, setTab] = useState<ConstraintTab>('simultaneous');
  const [selectedTeacherId, setSelectedTeacherId] = useState<string>(
    project.teachers[0]?.id || ''
  );
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomCap, setNewRoomCap] = useState(1);
  const [consecSearch, setConsecSearch] = useState('');

  const teacherMap = new Map(project.teachers.map((t) => [t.id, t]));
  const subjectMap = new Map(project.subjects.map((s) => [s.id, s]));
  const classMap = new Map(project.classes.map((c) => [c.id, c]));

  const selectedTeacher = project.teachers.find((t) => t.id === selectedTeacherId) || project.teachers[0];

  const toggleForbiddenSlot = (teacherId: string, day: number, period: number) => {
    const key = `${day}-${period}`;
    onChange({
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
    });
  };

  const toggleForbiddenDay = (teacherId: string, day: number) => {
    const t = project.teachers.find((x) => x.id === teacherId);
    if (!t) return;
    const dayKeys = [0, 1, 2, 3, 4, 5, 6].map((p) => `${day}-${p}`);
    const allSet = dayKeys.every((k) => t.forbiddenSlots.includes(k));
    onChange({
      ...project,
      teachers: project.teachers.map((x) => {
        if (x.id !== teacherId) return x;
        const filtered = x.forbiddenSlots.filter((k) => !dayKeys.includes(k));
        return {
          ...x,
          forbiddenSlots: allSet ? filtered : [...filtered, ...dayKeys],
        };
      }),
      updatedAt: new Date().toISOString(),
    });
  };

  const deleteSimGroup = (gid: string) => {
    onChange({
      ...project,
      simultaneousGroups: project.simultaneousGroups.filter((g) => g.id !== gid),
      assignments: project.assignments.map((a) =>
        a.simultaneousGroupId === gid ? { ...a, simultaneousGroupId: '' } : a
      ),
      updatedAt: new Date().toISOString(),
    });
  };

  const addSpecialRoom = () => {
    const name = newRoomName.trim();
    if (!name) return;
    const id = `RM_${Date.now().toString(36)}`;
    onChange({
      ...project,
      specialRooms: [...project.specialRooms, { id, name, capacity: Math.max(1, newRoomCap) }],
      updatedAt: new Date().toISOString(),
    });
    setNewRoomName('');
    setNewRoomCap(1);
  };

  const deleteSpecialRoom = (rid: string) => {
    onChange({
      ...project,
      specialRooms: project.specialRooms.filter((r) => r.id !== rid),
      assignments: project.assignments.map((a) =>
        a.specialRoomId === rid ? { ...a, specialRoomId: '' } : a
      ),
      updatedAt: new Date().toISOString(),
    });
  };

  const tabs: { id: ConstraintTab; label: string; icon: React.ReactNode; badge?: number }[] = [
    {
      id: 'simultaneous',
      label: '동시수업 · 고교학점제 타임',
      icon: <Layers className="w-4 h-4" />,
      badge: project.simultaneousGroups.length,
    },
    {
      id: 'forbidden',
      label: '교사 배정금지 교시',
      icon: <Ban className="w-4 h-4" />,
      badge: project.teachers.filter((t) => t.forbiddenSlots.length > 0).length,
    },
    {
      id: 'rooms',
      label: '특별실 등록 및 연결',
      icon: <DoorOpen className="w-4 h-4" />,
      badge: project.specialRooms.length,
    },
    {
      id: 'consecutive',
      label: '연속수업 (2·3연강)',
      icon: <Link2 className="w-4 h-4" />,
      badge: project.assignments.filter((a) => a.consecutive > 1).length,
    },
  ];

  return (
    <div className="flex flex-col h-full bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="flex items-center gap-1 px-4 pt-3 pb-2 border-b border-slate-200 bg-slate-50/70 overflow-x-auto">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium transition whitespace-nowrap ${
              tab === t.id
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-200/70'
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
            {t.badge !== undefined && (
              <span
                className={`text-xs px-1.5 py-0.5 rounded-full ${
                  tab === t.id ? 'bg-indigo-500 text-white' : 'bg-slate-200 text-slate-700'
                }`}
              >
                {t.badge}
              </span>
            )}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-auto p-5">
        {tab === 'simultaneous' && (
          <div className="space-y-4">
            <div className="bg-indigo-50/70 border border-indigo-200 rounded-xl p-3.5 text-xs text-indigo-900">
              <strong>동시수업 / 고교학점제 타임블록 (`동시수업2`, `고교학점제`)</strong>: 같은 타임(예: 2학년 A타임, 3학년 G타임, 1학년 영어 이동수업)에 묶인 학급·교사들은 자동배정 및 수동 이동 시 항상 동일한 요일·교시로 동기화됩니다.
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {project.simultaneousGroups.map((grp) => (
                <div key={grp.id} className="border border-slate-200 rounded-xl p-4 bg-white shadow-xs flex flex-col">
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div>
                      <span className="inline-block text-[11px] font-bold px-2 py-0.5 rounded bg-indigo-100 text-indigo-700 mb-1">
                        {grp.grade}학년 · 주 {grp.hours}시간
                      </span>
                      <h4 className="font-bold text-slate-800 text-sm">{grp.name}</h4>
                    </div>
                    <button
                      onClick={() => deleteSimGroup(grp.id)}
                      className="p-1 text-slate-400 hover:text-rose-600 rounded"
                      title="동시수업 그룹 해제"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="flex-1 overflow-auto max-h-44 space-y-1 pr-1">
                    {grp.assignmentIds.map((aid) => {
                      const a = project.assignments.find((x) => x.id === aid);
                      if (!a) return null;
                      return (
                        <div
                          key={aid}
                          className="flex items-center justify-between text-xs px-2 py-1 rounded bg-slate-50 border border-slate-100"
                        >
                          <span className="font-semibold text-slate-700">
                            {classMap.get(a.classId)?.name || a.classId}
                          </span>
                          <span className="text-indigo-700 font-medium">
                            {subjectMap.get(a.subjectId)?.shortName}
                          </span>
                          <span className="text-slate-500">
                            {teacherMap.get(a.teacherId)?.name} ({a.hours}h)
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'forbidden' && selectedTeacher && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-4 border border-slate-200 rounded-xl overflow-hidden flex flex-col max-h-[540px]">
              <div className="p-3 bg-slate-50 border-b border-slate-200 font-bold text-sm text-slate-700">
                교사 선택 (배정금지 지정)
              </div>
              <div className="overflow-auto divide-y divide-slate-100">
                {project.teachers.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setSelectedTeacherId(t.id)}
                    className={`w-full flex items-center justify-between px-4 py-2.5 text-sm text-left transition ${
                      selectedTeacher.id === t.id
                        ? 'bg-indigo-50 text-indigo-900 font-bold'
                        : 'hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <span>{t.name}</span>
                    {t.forbiddenSlots.length > 0 && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold">
                        금지 {t.forbiddenSlots.length}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-8 space-y-4">
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 text-xs text-amber-900">
                <strong>컴시간 배정금지 규칙 (`임시금지교사`)</strong>: 셀을 클릭하면 <span className="font-bold bg-amber-200 px-1 rounded">노란색(배정금지)</span>으로 전환됩니다. 요일 헤더를 클릭하면 해당 요일 전체를 일괄 금지/해제할 수 있습니다 (예: 출강 강사의 비출근 요일).
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                  <span className="font-bold text-slate-800">
                    {selectedTeacher.name} 교사 배정금지 시간표
                  </span>
                  <button
                    onClick={() =>
                      onChange({
                        ...project,
                        teachers: project.teachers.map((t) =>
                          t.id === selectedTeacher.id ? { ...t, forbiddenSlots: [] } : t
                        ),
                      })
                    }
                    className="text-xs px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100"
                  >
                    전체 해제
                  </button>
                </div>
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="bg-slate-50">
                      <th className="py-2.5 px-3 border-b border-r border-slate-200 w-20">교시</th>
                      {project.meta.days.map((d, dIdx) => (
                        <th key={d} className="py-2.5 px-2 border-b border-r border-slate-200">
                          <button
                            onClick={() => toggleForbiddenDay(selectedTeacher.id, dIdx)}
                            className="w-full py-1 rounded hover:bg-amber-100 font-bold text-slate-700 transition"
                            title="클릭하여 해당 요일 전체 금지/해제"
                          >
                            {d}요일 ▾
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[0, 1, 2, 3, 4, 5, 6].map((p) => (
                      <tr key={p}>
                        <td className="py-3 px-3 text-center font-semibold bg-slate-50 border-b border-r border-slate-200 text-slate-600">
                          {p + 1}교시
                        </td>
                        {project.meta.days.map((_, dIdx) => {
                          const isForb = selectedTeacher.forbiddenSlots.includes(`${dIdx}-${p}`);
                          return (
                            <td
                              key={dIdx}
                              onClick={() => toggleForbiddenSlot(selectedTeacher.id, dIdx, p)}
                              className={`py-3 px-2 text-center border-b border-r border-slate-200 cursor-pointer select-none transition ${
                                isForb
                                  ? 'bg-amber-200/90 text-amber-950 font-bold hover:bg-amber-300'
                                  : 'bg-white hover:bg-slate-50 text-slate-300'
                              }`}
                            >
                              {isForb ? '배정금지' : '가능'}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {tab === 'rooms' && (
          <div className="space-y-5 max-w-4xl">
            <div className="flex flex-wrap items-center gap-2 bg-slate-50 p-4 rounded-xl border border-slate-200">
              <input
                value={newRoomName}
                onChange={(e) => setNewRoomName(e.target.value)}
                placeholder="새 특별실명 (예: 물리실, 가사실)"
                className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg flex-1 min-w-[200px]"
              />
              <label className="text-xs font-semibold text-slate-600">동시 수용 학급:</label>
              <input
                type="number"
                min={1}
                max={5}
                value={newRoomCap}
                onChange={(e) => setNewRoomCap(Number(e.target.value) || 1)}
                className="w-16 px-2 py-2 text-sm bg-white border border-slate-300 rounded-lg text-center"
              />
              <button
                onClick={addSpecialRoom}
                className="flex items-center gap-1.5 px-4 py-2 bg-indigo-600 text-white text-sm font-medium rounded-lg hover:bg-indigo-700"
              >
                <Plus className="w-4 h-4" /> 특별실 추가
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {project.specialRooms.map((r) => {
                const usedCount = project.assignments.filter((a) => a.specialRoomId === r.id).length;
                return (
                  <div key={r.id} className="border border-slate-200 rounded-xl p-4 flex items-center justify-between">
                    <div>
                      <div className="font-bold text-slate-800">{r.name}</div>
                      <div className="text-xs text-slate-500">
                        최대 동시 {r.capacity}학급 · 연결 수업 {usedCount}건
                      </div>
                    </div>
                    <button
                      onClick={() => deleteSpecialRoom(r.id)}
                      className="p-1.5 text-slate-400 hover:text-rose-600 rounded"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {tab === 'consecutive' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-slate-600">
                각 수업 배정 건별로 <strong>일반(1) / 2연강 / 3연강</strong> 및 <strong>특별실</strong>을 설정할 수 있습니다.
              </p>
              <input
                value={consecSearch}
                onChange={(e) => setConsecSearch(e.target.value)}
                placeholder="교사, 과목, 학급 검색..."
                className="px-3 py-1.5 text-sm border border-slate-300 rounded-lg w-60"
              />
            </div>

            <div className="border border-slate-200 rounded-xl overflow-auto max-h-[540px]">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 sticky top-0 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3 text-left">학급</th>
                    <th className="py-2 px-3 text-left">과목</th>
                    <th className="py-2 px-3 text-left">교사</th>
                    <th className="py-2 px-3 text-center">시수</th>
                    <th className="py-2 px-3 text-center">연속수업</th>
                    <th className="py-2 px-3 text-left">특별실 지정</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {project.assignments
                    .filter((a) => {
                      if (!consecSearch.trim()) return true;
                      const t = teacherMap.get(a.teacherId)?.name || '';
                      const s = subjectMap.get(a.subjectId)?.shortName || '';
                      const c = classMap.get(a.classId)?.name || '';
                      return t.includes(consecSearch) || s.includes(consecSearch) || c.includes(consecSearch);
                    })
                    .slice(0, 150)
                    .map((a) => (
                      <tr key={a.id} className="hover:bg-slate-50">
                        <td className="py-1.5 px-3 font-semibold">{classMap.get(a.classId)?.name}</td>
                        <td className="py-1.5 px-3 text-indigo-700 font-medium">
                          {subjectMap.get(a.subjectId)?.shortName}
                        </td>
                        <td className="py-1.5 px-3">{teacherMap.get(a.teacherId)?.name}</td>
                        <td className="py-1.5 px-3 text-center">{a.hours}</td>
                        <td className="py-1.5 px-3 text-center">
                          <select
                            value={a.consecutive}
                            onChange={(e) => {
                              const val = Number(e.target.value) as 1 | 2 | 3;
                              onChange({
                                ...project,
                                assignments: project.assignments.map((x) =>
                                  x.id === a.id ? { ...x, consecutive: val } : x
                                ),
                              });
                            }}
                            className="px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                          >
                            <option value={1}>일반 (1시간)</option>
                            <option value={2}>2연강</option>
                            <option value={3}>3연강</option>
                          </select>
                        </td>
                        <td className="py-1.5 px-3">
                          <select
                            value={a.specialRoomId}
                            onChange={(e) =>
                              onChange({
                                ...project,
                                assignments: project.assignments.map((x) =>
                                  x.id === a.id ? { ...x, specialRoomId: e.target.value } : x
                                ),
                              })
                            }
                            className="px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                          >
                            <option value="">없음</option>
                            {project.specialRooms.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.name}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
