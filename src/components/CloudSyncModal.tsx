import React, { useState, useEffect } from 'react';
import {
  Cloud,
  CloudUpload,
  CloudDownload,
  History,
  ShieldCheck,
  X,
  LogIn,
  LogOut,
  Trash2,
  Copy,
  Check,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type { TimetableProject, SnapshotRecord } from '../types/timetable';
import {
  ISOLATED_COLLECTION,
  RECOMMENDED_ISOLATED_RULES,
  saveProjectToFirebase,
  listProjectsFromFirebase,
  loadProjectFromFirebase,
  deleteProjectFromFirebase,
  saveSnapshotToFirebase,
  signInWithGoogle,
  signOutGoogle,
  type CloudProjectSummary,
} from '../firebase/firebaseClient';

interface Props {
  open: boolean;
  onClose: () => void;
  user: User | null;
  project: TimetableProject;
  snapshots: SnapshotRecord[];
  onLoadProject: (proj: TimetableProject) => void;
  onCreateSnapshot: (name: string) => SnapshotRecord;
  onRestoreSnapshot: (snap: SnapshotRecord) => void;
}

export const CloudSyncModal: React.FC<Props> = ({
  open,
  onClose,
  user,
  project,
  snapshots,
  onLoadProject,
  onCreateSnapshot,
  onRestoreSnapshot,
}) => {
  const [cloudList, setCloudList] = useState<CloudProjectSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [snapName, setSnapName] = useState('');
  const [copiedRules, setCopiedRules] = useState(false);

  const refreshList = async () => {
    setLoading(true);
    const res = await listProjectsFromFirebase();
    setLoading(false);
    if (res.error) {
      setStatusMsg({ type: 'err', text: `클라우드 조회 안내: ${res.error}` });
    } else {
      setCloudList(res.projects);
    }
  };

  useEffect(() => {
    if (open) {
      setStatusMsg(null);
      refreshList();
    }
  }, [open, user]);

  if (!open) return null;

  const handleSaveCloud = async () => {
    setLoading(true);
    setStatusMsg(null);
    const res = await saveProjectToFirebase(project);
    setLoading(false);
    if (res.ok) {
      setStatusMsg({
        type: 'ok',
        text: `Firebase 전용 컬렉션(${ISOLATED_COLLECTION})에 안전하게 저장되었습니다.`,
      });
      refreshList();
    } else {
      setStatusMsg({ type: 'err', text: `저장 실패: ${res.error}` });
    }
  };

  const handleLoadCloud = async (id: string) => {
    setLoading(true);
    const res = await loadProjectFromFirebase(id);
    setLoading(false);
    if (res.project) {
      onLoadProject(res.project);
      setStatusMsg({ type: 'ok', text: `'${res.project.meta.title}' 불러오기 완료!` });
    } else {
      setStatusMsg({ type: 'err', text: res.error || '불러오기 실패' });
    }
  };

  const handleDeleteCloud = async (id: string) => {
    if (!confirm('클라우드에서 이 시간표 문서만 삭제하시겠습니까? (기존 다른 앱 데이터에는 영향 없음)')) return;
    await deleteProjectFromFirebase(id);
    refreshList();
  };

  const handleSnapshot = async () => {
    const label = snapName.trim() || `기록 ${new Date().toLocaleTimeString('ko-KR')}`;
    const snap = onCreateSnapshot(label);
    setSnapName('');
    await saveSnapshotToFirebase(project.meta.id, snap);
    setStatusMsg({ type: 'ok', text: `스냅샷 '${label}' 저장 완료 (로컬 + 클라우드 시도).` });
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full max-h-[88vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Cloud className="w-5 h-5 text-indigo-400" />
            <div>
              <h2 className="font-bold text-base">Firebase 클라우드 저장소 · 버전 기록 (`서버주간파일`)</h2>
              <p className="text-[11px] text-slate-300">
                프로젝트: <code className="text-indigo-300">gen-lang-client-0187740097</code> · 격리 컬렉션:{' '}
                <code className="text-emerald-300">{ISOLATED_COLLECTION}</code>
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 hover:bg-slate-800 rounded-lg">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-auto p-5 space-y-5">
          {/* Isolation Guarantee Banner */}
          <div className="flex items-start gap-2.5 bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-xs text-emerald-900">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <div>
              <strong>기존 앱 데이터 100% 격리 보장</strong>: 이 앱은 오직{' '}
              <code>{ISOLATED_COLLECTION}</code> 컬렉션만 사용하며, 같은 Firebase 프로젝트 내 기존 앱의
              컬렉션·문서·보안 규칙에 절대 접근하거나 수정하지 않습니다.
            </div>
          </div>

          {/* Auth + Save Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
            <div className="text-xs text-slate-700">
              {user ? (
                <span>
                  로그인됨: <strong>{user.email || user.displayName}</strong>
                </span>
              ) : (
                <span>비로그인 상태 (Firestore 규칙에 따라 Google 로그인이 필요할 수 있습니다)</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {user ? (
                <button
                  onClick={() => signOutGoogle()}
                  className="flex items-center gap-1 px-3 py-1.5 text-xs border border-slate-300 bg-white rounded-lg hover:bg-slate-100"
                >
                  <LogOut className="w-3.5 h-3.5" /> 로그아웃
                </button>
              ) : (
                <button
                  onClick={async () => {
                    try {
                      await signInWithGoogle();
                    } catch (e: unknown) {
                      setStatusMsg({
                        type: 'err',
                        text: `로그인 실패: ${e instanceof Error ? e.message : String(e)}`,
                      });
                    }
                  }}
                  className="flex items-center gap-1 px-3 py-1.5 text-xs border border-slate-300 bg-white rounded-lg hover:bg-slate-100 font-medium"
                >
                  <LogIn className="w-3.5 h-3.5" /> Google 로그인
                </button>
              )}
              <button
                onClick={handleSaveCloud}
                disabled={loading}
                className="flex items-center gap-1.5 px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg"
              >
                <CloudUpload className="w-3.5 h-3.5" /> 현재 시간표 클라우드 저장
              </button>
            </div>
          </div>

          {statusMsg && (
            <div
              className={`p-3 rounded-xl text-xs border ${
                statusMsg.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              {statusMsg.text}
            </div>
          )}

          {/* Cloud Projects List */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-800 flex items-center gap-1.5">
                <CloudDownload className="w-4 h-4 text-indigo-600" /> 클라우드 저장 목록
              </h3>
              <button onClick={refreshList} className="text-xs text-indigo-600 hover:underline">
                새로고침
              </button>
            </div>
            <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-44 overflow-auto">
              {cloudList.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-400">
                  {loading ? '불러오는 중...' : '클라우드에 저장된 시간표가 없거나 접근 권한이 필요합니다.'}
                </div>
              ) : (
                cloudList.map((item) => (
                  <div key={item.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50">
                    <div>
                      <div className="font-bold text-xs text-slate-800">
                        {item.schoolName} — {item.title}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {item.cellCount}개 수업 · {new Date(item.updatedAt).toLocaleString('ko-KR')}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => handleLoadCloud(item.id)}
                        className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-md text-xs font-semibold"
                      >
                        불러오기
                      </button>
                      <button
                        onClick={() => handleDeleteCloud(item.id)}
                        className="p-1 text-slate-400 hover:text-rose-600 rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Local & Cloud Snapshots (기록열기) */}
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-slate-800 flex items-center gap-1.5">
              <History className="w-4 h-4 text-indigo-600" /> 작업 스냅샷 기록 (`기록열기`)
            </h3>
            <div className="flex gap-2">
              <input
                value={snapName}
                onChange={(e) => setSnapName(e.target.value)}
                placeholder="스냅샷 이름 (예: AI 자동배정 직후)"
                className="flex-1 px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
              <button
                onClick={handleSnapshot}
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold rounded-lg"
              >
                현재 상태 기록
              </button>
            </div>
            <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-36 overflow-auto">
              {snapshots.length === 0 ? (
                <div className="p-3 text-center text-xs text-slate-400">저장된 작업 스냅샷이 없습니다.</div>
              ) : (
                snapshots.map((s) => (
                  <div key={s.id} className="px-3.5 py-2 flex items-center justify-between text-xs hover:bg-slate-50">
                    <div>
                      <span className="font-bold text-slate-800">{s.name}</span>
                      <span className="text-slate-500 ml-2">
                        배정 {s.assignedCount} / 미배정 {s.unassignedCount} ·{' '}
                        {new Date(s.createdAt).toLocaleTimeString('ko-KR')}
                      </span>
                    </div>
                    <button
                      onClick={() => {
                        onRestoreSnapshot(s);
                        onClose();
                      }}
                      className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded font-semibold"
                    >
                      복원
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Optional non-destructive Firestore rules snippet */}
          <details className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs">
            <summary className="cursor-pointer font-semibold text-slate-700">
              Firestore 보안 규칙 추가 안내 (기존 앱 규칙 비간섭)
            </summary>
            <div className="mt-2 space-y-2">
              <p className="text-slate-600">
                만약 <code>Missing or insufficient permissions</code> 오류가 발생하면 Firebase Console의
                Firestore Rules에 아래 전용 블록만 덧붙여 주세요 (기존 앱 규칙은 건드리지 마세요).
              </p>
              <div className="relative">
                <pre className="bg-slate-900 text-slate-100 p-3 rounded-lg overflow-x-auto text-[11px] font-mono">
                  {RECOMMENDED_ISOLATED_RULES}
                </pre>
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(RECOMMENDED_ISOLATED_RULES);
                    setCopiedRules(true);
                    setTimeout(() => setCopiedRules(false), 1800);
                  }}
                  className="absolute top-2 right-2 px-2 py-1 bg-slate-700 hover:bg-slate-600 text-white rounded text-[11px] flex items-center gap-1"
                >
                  {copiedRules ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copiedRules ? '복사됨' : '복사'}
                </button>
              </div>
            </div>
          </details>
        </div>
      </div>
    </div>
  );
};
