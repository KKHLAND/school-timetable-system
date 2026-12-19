import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  CalendarClock,
  Database,
  Sliders,
  Grid3X3,
  Activity,
  Upload,
  Download,
  Cloud,
  Undo2,
  Redo2,
  FileSpreadsheet,
  FileArchive,
  Sparkles,
  RotateCcw,
  FileJson,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type { TimetableProject, SnapshotRecord } from './types/timetable';
import {
  createSample2026S2Project,
  parseProjectJson,
  downloadProjectJson,
} from './data/loadSample';
import { importTeacherHoursExcel, exportMasterAndWeeklyExcel, exportNeisCsvZip } from './parsers/excelIO';
import { parseComciganHrFile } from './parsers/hrBinaryParser';
import { analyzeTimetable } from './engine/diagnostics';
import {
  subscribeAuth,
  loadLocalProject,
  saveLocalProject,
  loadLocalSnapshots,
  saveLocalSnapshots,
  clearLocalStorageData,
} from './firebase/firebaseClient';
import { BasicDataView } from './components/BasicDataView';
import { ConstraintsView } from './components/ConstraintsView';
import { TimetableEditorView } from './components/TimetableEditorView';
import { MasterViews } from './components/MasterViews';
import { AnalysisView } from './components/AnalysisView';
import { CreditSystemAIPanel } from './components/CreditSystemAIPanel';
import { SimultaneousWorkspace } from './components/SimultaneousWorkspace';
import { CoTeachingWorkspace } from './components/CoTeachingWorkspace';
import { CloudSyncModal } from './components/CloudSyncModal';
import { DataResetModal } from './components/DataResetModal';

type MainTab = 'basic' | 'simultaneous' | 'coteach' | 'constraints' | 'analysis' | 'editor' | 'master' | 'ai';

export default function App() {
  const [project, setProject] = useState<TimetableProject>(() => {
    const saved = loadLocalProject();
    return saved || createSample2026S2Project(true);
  });
  const [history, setHistory] = useState<TimetableProject[]>([]);
  const [future, setFuture] = useState<TimetableProject[]>([]);
  const [snapshots, setSnapshots] = useState<SnapshotRecord[]>(() => loadLocalSnapshots());
  const [activeTab, setActiveTab] = useState<MainTab>('editor');
  const [focusTarget, setFocusTarget] = useState<{ teacherId?: string; classId?: string }>({});
  const [cloudOpen, setCloudOpen] = useState(false);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [toast, setToast] = useState<string>('');
  const [importMenuOpen, setImportMenuOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return subscribeAuth(setUser);
  }, []);

  useEffect(() => {
    saveLocalProject(project);
  }, [project]);

  // Global Ctrl+Z / Ctrl+Y undo-redo shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if (
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))
      ) {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 3500);
  };

  const handleProjectChange = (next: TimetableProject, pushHistory = false) => {
    if (pushHistory) {
      setHistory((prev) => [...prev.slice(-29), project]);
      setFuture([]);
    }
    setProject(next);
  };

  const handleUndo = () => {
    if (history.length === 0) return;
    const prev = history[history.length - 1];
    setFuture((f) => [project, ...f.slice(0, 29)]);
    setHistory((h) => h.slice(0, -1));
    setProject(prev);
  };

  const handleRedo = () => {
    if (future.length === 0) return;
    const next = future[0];
    setHistory((h) => [...h.slice(-29), project]);
    setFuture((f) => f.slice(1));
    setProject(next);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    try {
      const buf = await file.arrayBuffer();
      let imported: TimetableProject;
      const lowerName = file.name.toLowerCase();
      if (lowerName.endsWith('.json')) {
        const text = new TextDecoder('utf-8').decode(buf);
        imported = parseProjectJson(text);
        showToast(
          `외부 JSON 불러오기 완료! (${imported.meta.schoolName} · 교사 ${imported.teachers.length}명 · 학급 ${imported.classes.length}개)`
        );
      } else if (lowerName.endsWith('.hr')) {
        imported = await parseComciganHrFile(buf, file.name);
        showToast(
          `컴시간 .hr 바이너리 불러오기 완료! (${imported.meta.schoolName} · ${imported.teachers.length}명 · ${imported.schedule.length}시수)`
        );
      } else {
        imported = await importTeacherHoursExcel(buf, file.name);
        showToast(
          `교사별 시수표 불러오기 완료! (교사 ${imported.teachers.length}명 · 학급 ${imported.classes.length}개 · 동시수업 ${imported.simultaneousGroups.length}개 자동 감지)`
        );
      }
      handleProjectChange(imported, true);
      setImportMenuOpen(false);
    } catch (err: unknown) {
      showToast(`불러오기 오류: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const { stats } = useMemo(() => analyzeTimetable(project), [project]);

  const handleCreateSnapshot = (name: string): SnapshotRecord => {
    const snap: SnapshotRecord = {
      id: `SNAP_${Date.now()}`,
      name,
      createdAt: new Date().toISOString(),
      assignedCount: stats.assignedHours,
      unassignedCount: stats.unassignedHours,
      conflictCount: stats.errorCount,
      schedule: project.schedule.map((c) => ({ ...c })),
    };
    const nextSnaps = [snap, ...snapshots].slice(0, 20);
    setSnapshots(nextSnaps);
    saveLocalSnapshots(nextSnaps);
    return snap;
  };

  const handleRestoreSnapshot = (snap: SnapshotRecord) => {
    handleProjectChange(
      {
        ...project,
        schedule: snap.schedule.map((c) => ({ ...c })),
        updatedAt: new Date().toISOString(),
        version: project.version + 1,
      },
      true
    );
    showToast(`스냅샷 '${snap.name}' 복원 완료`);
  };

  const navItems: { id: MainTab; label: string; icon: React.ReactNode; badge?: string }[] = [
    { id: 'basic', label: '① 기초자료 · 시수표', icon: <Database className="w-4 h-4" /> },
    {
      id: 'simultaneous',
      label: '② 동시수업 배정',
      icon: <Sparkles className="w-4 h-4 text-rose-300" />,
      badge: project.simultaneousGroups.length > 0 ? `${project.simultaneousGroups.length}` : undefined,
    },
    {
      id: 'coteach',
      label: '③ 복수수업 · 일괄배정',
      icon: <Sliders className="w-4 h-4 text-emerald-300" />,
      badge: (project.coTeachingPairs?.length || 0) > 0 ? `${project.coTeachingPairs?.length}` : undefined,
    },
    { id: 'constraints', label: '④ 금지 · 특별실 · 연강', icon: <Sliders className="w-4 h-4" /> },
    {
      id: 'analysis',
      label: '⑤ 배정검색 및 조정',
      icon: <Activity className="w-4 h-4" />,
      badge: stats.errorCount > 0 ? `${stats.errorCount}` : undefined,
    },
    { id: 'editor', label: '⑥ 배정교시 이동하기', icon: <CalendarClock className="w-4 h-4" /> },
    { id: 'master', label: '⑦ 전체 · 주간 열람', icon: <Grid3X3 className="w-4 h-4" /> },
    { id: 'ai', label: '✨ AI 학점제 도우미', icon: <Sparkles className="w-4 h-4 text-amber-300" /> },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-slate-100">
      {/* Top Bar */}
      <header className="bg-slate-900 text-white border-b border-slate-800 sticky top-0 z-40">
        <div className="max-w-[1680px] mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          {/* Brand */}
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center shadow-md">
              <CalendarClock className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-extrabold text-sm sm:text-base tracking-tight">
                  컴시간 주간시간표 작성기
                </h1>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-400/30">
                  REA Web Clone
                </span>
              </div>
              <div className="text-[11px] text-slate-400">
                {project.meta.schoolName} · {project.meta.year}학년도 {project.meta.semester}학기 · 배정{' '}
                <span className="text-emerald-400 font-bold">
                  {stats.assignedHours}/{stats.totalRequiredHours}
                </span>
                {stats.errorCount > 0 && (
                  <span className="text-rose-400 font-bold ml-1.5">충돌 {stats.errorCount}건</span>
                )}
              </div>
            </div>
          </div>

          {/* Right Action Controls */}
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Undo / Redo */}
            <div className="flex items-center bg-slate-800 rounded-lg p-0.5 mr-1">
              <button
                onClick={handleUndo}
                disabled={history.length === 0}
                className="p-1.5 rounded-md hover:bg-slate-700 disabled:opacity-30"
                title="되돌리기 (Undo)"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                onClick={handleRedo}
                disabled={future.length === 0}
                className="p-1.5 rounded-md hover:bg-slate-700 disabled:opacity-30"
                title="다시 실행 (Redo)"
              >
                <Redo2 className="w-4 h-4" />
              </button>
            </div>

            {/* Hidden File Input */}
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.hr,.json"
              onChange={handleFileUpload}
              className="hidden"
            />

            {/* Data Reset / External App Bridge Button */}
            <button
              onClick={() => setResetModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-600/90 hover:bg-rose-500 text-xs font-bold rounded-lg border border-rose-500/60"
              title="전체 데이터 초기화, 새로 시작 및 외부 데이터 수집 앱 JSON 연동"
            >
              <RotateCcw className="w-3.5 h-3.5" /> 데이터 초기화
            </button>

            {/* Import Dropdown */}
            <div className="relative">
              <button
                onClick={() => setImportMenuOpen((v) => !v)}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-xs font-semibold rounded-lg border border-slate-700"
              >
                <Upload className="w-3.5 h-3.5 text-sky-400" /> 불러오기 ▾
              </button>
              {importMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-76 bg-white text-slate-800 rounded-xl shadow-xl border border-slate-200 py-1.5 z-50 text-xs">
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full px-3.5 py-2 text-left hover:bg-indigo-50 flex items-center gap-2 font-semibold"
                  >
                    <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                    <div>
                      <div>엑셀(.xlsx) · 컴시간(.hr) · JSON 파일</div>
                      <div className="text-[10px] text-slate-500 font-normal">
                        시수표 엑셀, 원본 .hr 바이너리, 외부앱 JSON 지원
                      </div>
                    </div>
                  </button>
                  <button
                    onClick={() => {
                      downloadProjectJson(project);
                      setImportMenuOpen(false);
                      showToast('현재 시간표 데이터 JSON 내보내기 완료!');
                    }}
                    className="w-full px-3.5 py-2 text-left hover:bg-indigo-50 flex items-center gap-2 font-semibold"
                  >
                    <FileJson className="w-4 h-4 text-indigo-600" />
                    <div>
                      <div>현재 데이터 JSON 내보내기</div>
                      <div className="text-[10px] text-slate-500 font-normal">
                        외부 데이터 수집 앱 연동용 표준 JSON 저장
                      </div>
                    </div>
                  </button>
                  <div className="my-1 border-t border-slate-100" />
                  <button
                    onClick={() => {
                      handleProjectChange(createSample2026S2Project(true), true);
                      setImportMenuOpen(false);
                      showToast('2026학년도 2학기 원묵고 완성 시간표 로드 완료');
                    }}
                    className="w-full px-3.5 py-2 text-left hover:bg-indigo-50 flex items-center gap-2"
                  >
                    <Sparkles className="w-4 h-4 text-indigo-600" />
                    <div>
                      <div className="font-semibold">2026-2학기 완성 시간표 샘플</div>
                      <div className="text-[10px] text-slate-500">실제 원묵고 33학급·67교사·789시수</div>
                    </div>
                  </button>
                  <button
                    onClick={() => {
                      handleProjectChange(createSample2026S2Project(false), true);
                      setImportMenuOpen(false);
                      showToast('2026학년도 2학기 시수표(미배정) 로드 완료 — AI 자동배정을 실행해보세요!');
                    }}
                    className="w-full px-3.5 py-2 text-left hover:bg-indigo-50 flex items-center gap-2"
                  >
                    <Database className="w-4 h-4 text-amber-600" />
                    <div>
                      <div className="font-semibold">2026-2학기 시수표만 (자동배정 테스트)</div>
                      <div className="text-[10px] text-slate-500">동시수업 19개 그룹 + 미배정 상태</div>
                    </div>
                  </button>
                </div>
              )}
            </div>

            {/* Export Excel */}
            <button
              onClick={() => {
                exportMasterAndWeeklyExcel(project);
                showToast('전체시간표_주간시간표.xlsx 다운로드 완료!');
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-xs font-bold rounded-lg"
              title="컴시간 호환 전체시간표 + 주간시간표 엑셀 저장"
            >
              <Download className="w-3.5 h-3.5" /> 엑셀 출력
            </button>

            {/* Export NEIS CSV ZIP */}
            <button
              onClick={async () => {
                await exportNeisCsvZip(project);
                showToast('NEIS 기초시간표 CSV 일괄 ZIP 다운로드 완료!');
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-xs font-semibold rounded-lg border border-slate-700"
              title="나이스(NEIS) 학급별 기초시간표 CSV 일괄 내보내기"
            >
              <FileArchive className="w-3.5 h-3.5 text-amber-400" /> NEIS CSV
            </button>

            {/* Firebase Cloud Sync */}
            <button
              onClick={() => setCloudOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-xs font-bold rounded-lg shadow-xs"
            >
              <Cloud className="w-3.5 h-3.5" />
              <span>Firebase 저장</span>
              {user && <span className="w-2 h-2 rounded-full bg-emerald-400" />}
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="bg-slate-800/80 border-t border-slate-700/80">
          <div className="max-w-[1680px] mx-auto px-4 flex items-center gap-1 overflow-x-auto">
            {navItems.map((item) => (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold border-b-2 transition whitespace-nowrap ${
                  activeTab === item.id
                    ? 'border-indigo-400 text-white bg-slate-900/60'
                    : 'border-transparent text-slate-300 hover:text-white hover:bg-slate-700/40'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
                {item.badge && (
                  <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-rose-500 text-white font-bold">
                    {item.badge}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 bg-slate-900 text-white px-4 py-2.5 rounded-xl shadow-xl border border-slate-700 text-xs font-medium">
          {toast}
        </div>
      )}

      {/* Main Workspace */}
      <main className="flex-1 max-w-[1680px] w-full mx-auto p-3 sm:p-4">
        {activeTab === 'editor' && (
          <TimetableEditorView
            project={project}
            onChange={handleProjectChange}
            focusTeacherId={focusTarget.teacherId}
            focusClassId={focusTarget.classId}
          />
        )}
        {activeTab === 'ai' && (
          <CreditSystemAIPanel
            project={project}
            onApplyProject={(next, msg) => {
              handleProjectChange(next, true);
              showToast(msg);
            }}
            onJumpToTeacher={(teacherId) => {
              setFocusTarget({ teacherId });
              setActiveTab('editor');
            }}
          />
        )}
        {activeTab === 'basic' && (
          <BasicDataView project={project} onChange={(p) => handleProjectChange(p, true)} />
        )}
        {activeTab === 'simultaneous' && (
          <SimultaneousWorkspace project={project} onChange={handleProjectChange} />
        )}
        {activeTab === 'coteach' && (
          <CoTeachingWorkspace project={project} onChange={handleProjectChange} />
        )}
        {activeTab === 'constraints' && (
          <ConstraintsView project={project} onChange={(p) => handleProjectChange(p, true)} />
        )}
        {activeTab === 'master' && (
          <MasterViews
            project={project}
            onJumpToEditor={(teacherId, classId) => {
              setFocusTarget({ teacherId, classId });
              setActiveTab('editor');
            }}
          />
        )}
        {activeTab === 'analysis' && (
          <AnalysisView
            project={project}
            onChange={handleProjectChange}
            onJumpToEditor={(teacherId, classId) => {
              setFocusTarget({ teacherId, classId });
              setActiveTab('editor');
            }}
            onOpenCloudModal={() => setCloudOpen(true)}
            onOpenForbiddenTab={() => setActiveTab('constraints')}
          />
        )}
      </main>

      {/* Data Reset & External App JSON Modal */}
      <DataResetModal
        open={resetModalOpen}
        onClose={() => setResetModalOpen(false)}
        project={project}
        onResetFullEmpty={(emptyProject, shouldClearSnaps) => {
          clearLocalStorageData(shouldClearSnaps);
          if (shouldClearSnaps) setSnapshots([]);
          handleProjectChange(emptyProject, true);
          setActiveTab('basic');
          showToast(
            `${emptyProject.meta.schoolName} ${emptyProject.meta.year}학년도 ${emptyProject.meta.semester}학기 빈 시간표로 초기화했습니다.`
          );
        }}
        onClearScheduleOnly={() => {
          handleProjectChange(
            {
              ...project,
              schedule: [],
              updatedAt: new Date().toISOString(),
              version: project.version + 1,
            },
            true
          );
          showToast('배정된 시간표를 모두 비웠습니다 (기초자료·시수표·동시수업 유지).');
        }}
        onImportExternalJson={(imported) => {
          handleProjectChange(imported, true);
          setActiveTab('basic');
          showToast(
            `외부 앱 JSON 데이터 적용 완료! (${imported.meta.schoolName} · 교사 ${imported.teachers.length}명 · 시수 ${imported.assignments.length}건)`
          );
        }}
      />

      {/* Cloud Sync & Snapshots Modal */}
      <CloudSyncModal
        open={cloudOpen}
        onClose={() => setCloudOpen(false)}
        user={user}
        project={project}
        snapshots={snapshots}
        onLoadProject={(p) => {
          handleProjectChange(p, true);
          setCloudOpen(false);
          showToast(`클라우드에서 '${p.meta.title}' 불러오기 완료`);
        }}
        onCreateSnapshot={handleCreateSnapshot}
        onRestoreSnapshot={handleRestoreSnapshot}
      />
    </div>
  );
}
