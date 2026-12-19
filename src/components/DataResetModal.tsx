import React, { useState } from 'react';
import {
  RotateCcw,
  Trash2,
  X,
  FileJson,
  Download,
  Upload,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import type { TimetableProject } from '../types/timetable';
import {
  createEmptyProject,
  parseProjectJson,
  downloadProjectJson,
} from '../data/loadSample';

interface Props {
  open: boolean;
  onClose: () => void;
  project: TimetableProject;
  onResetFullEmpty: (emptyProject: TimetableProject, clearSnapshots: boolean) => void;
  onClearScheduleOnly: () => void;
  onImportExternalJson: (imported: TimetableProject) => void;
}

export const DataResetModal: React.FC<Props> = ({
  open,
  onClose,
  project,
  onResetFullEmpty,
  onClearScheduleOnly,
  onImportExternalJson,
}) => {
  const [schoolName, setSchoolName] = useState(project.meta.schoolName || '원묵고등학교');
  const [year, setYear] = useState(2027);
  const [semester, setSemester] = useState(1);
  const [g1, setG1] = useState(8);
  const [g2, setG2] = useState(8);
  const [g3, setG3] = useState(8);
  const [clearSnapshots, setClearSnapshots] = useState(false);

  // External Data Collection App JSON Bridge
  const [jsonText, setJsonText] = useState('');
  const [jsonError, setJsonError] = useState('');

  if (!open) return null;

  const handleFullReset = () => {
    const empty = createEmptyProject({
      schoolName,
      year,
      semester,
      gradeClassCounts: [g1, g2, g3],
    });
    onResetFullEmpty(empty, clearSnapshots);
    onClose();
  };

  const handleApplyPastedJson = () => {
    setJsonError('');
    try {
      const parsed = parseProjectJson(jsonText);
      onImportExternalJson(parsed);
      setJsonText('');
      onClose();
    } catch (err: unknown) {
      setJsonError(err instanceof Error ? err.message : 'JSON 파싱에 실패했습니다.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden text-xs">
        {/* Header */}
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <RotateCcw className="w-4 h-4 text-rose-400" />
            <h2 className="font-extrabold text-sm">데이터 초기화 · 외부 데이터 수집 앱 연동</h2>
          </div>
          <button onClick={onClose} className="p-1 hover:bg-slate-800 rounded-lg">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-auto p-5 space-y-5">
          {/* Option 1: Complete Blank Project Reset */}
          <div className="border-2 border-rose-200 bg-rose-50/40 rounded-xl p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-extrabold text-sm text-rose-900 flex items-center gap-1.5">
                  <Trash2 className="w-4 h-4 text-rose-600" /> 1. 전체 데이터 초기화 (처음부터 새로 시작)
                </h3>
                <p className="text-[11px] text-rose-800/80 mt-0.5">
                  기존 교사·과목·시수표·동시수업·복수수업·배정 시간표를 모두 비우고 새 학년도 빈 프로젝트로 시작합니다.
                  (Firebase 클라우드 데이터에는 영향을 주지 않습니다.)
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-white p-3 rounded-lg border border-rose-200/80">
              <div className="col-span-2">
                <label className="block text-[10px] font-bold text-slate-600 mb-1">학교명</label>
                <input
                  value={schoolName}
                  onChange={(e) => setSchoolName(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded text-xs"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">학년도</label>
                <input
                  type="number"
                  value={year}
                  onChange={(e) => setYear(Number(e.target.value) || 2027)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded text-xs"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">학기</label>
                <select
                  value={semester}
                  onChange={(e) => setSemester(Number(e.target.value))}
                  className="w-full px-2 py-1.5 border border-slate-300 rounded text-xs bg-white"
                >
                  <option value={1}>1학기</option>
                  <option value={2}>2학기</option>
                </select>
              </div>

              <div className="col-span-2 sm:col-span-4 flex flex-wrap items-center gap-3 pt-1">
                <span className="text-[11px] font-bold text-slate-600">기본 학급 수:</span>
                <label className="inline-flex items-center gap-1">
                  1학년
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={g1}
                    onChange={(e) => setG1(Number(e.target.value) || 0)}
                    className="w-12 text-center py-0.5 border border-slate-300 rounded"
                  />
                  반
                </label>
                <label className="inline-flex items-center gap-1">
                  2학년
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={g2}
                    onChange={(e) => setG2(Number(e.target.value) || 0)}
                    className="w-12 text-center py-0.5 border border-slate-300 rounded"
                  />
                  반
                </label>
                <label className="inline-flex items-center gap-1">
                  3학년
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={g3}
                    onChange={(e) => setG3(Number(e.target.value) || 0)}
                    className="w-12 text-center py-0.5 border border-slate-300 rounded"
                  />
                  반
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={clearSnapshots}
                  onChange={(e) => setClearSnapshots(e.target.checked)}
                />
                브라우저 로컬 스냅샷 기록도 함께 비우기
              </label>
              <button
                onClick={handleFullReset}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg flex items-center gap-1.5 shadow-xs"
              >
                <Trash2 className="w-3.5 h-3.5" /> 전체 데이터 비우고 새로 시작
              </button>
            </div>
          </div>

          {/* Option 2: Clear Schedule Only */}
          <div className="border border-amber-200 bg-amber-50/40 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-extrabold text-sm text-amber-950">
                2. 배정된 시간표만 비우기 (잠금 포함)
              </h3>
              <p className="text-[11px] text-amber-900/80 mt-0.5">
                교사·학급·시수표·동시수업·금지교시 설정은 그대로 두고 배정된 교시({project.schedule.length}개)만 0으로 초기화합니다.
              </p>
            </div>
            <button
              onClick={() => {
                onClearScheduleOnly();
                onClose();
              }}
              className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg shrink-0"
            >
              배정만 비우기
            </button>
          </div>

          {/* Option 3: External Data Collection App JSON Integration */}
          <div className="border border-indigo-200 bg-indigo-50/30 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-extrabold text-sm text-indigo-950 flex items-center gap-1.5">
                  <FileJson className="w-4 h-4 text-indigo-600" /> 3. 외부 데이터 수집 앱 연동 (JSON 입출력)
                </h3>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  다른 앱에서 수집한 교사·학급·시수·동시수업 JSON을 바로 붙여넣거나, 표준 JSON 템플릿을 내려받아 연동할 수 있습니다.
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() =>
                    downloadProjectJson(
                      createEmptyProject({ schoolName, year, semester, gradeClassCounts: [g1, g2, g3] }),
                      `시간표_연동_빈템플릿_${year}_${semester}학기.json`
                    )
                  }
                  className="px-2.5 py-1.5 bg-white hover:bg-indigo-50 border border-indigo-300 text-indigo-800 font-bold rounded-lg flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" /> 빈 템플릿 JSON
                </button>
                <button
                  onClick={() => downloadProjectJson(project)}
                  className="px-2.5 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-bold rounded-lg flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" /> 현재 데이터 JSON
                </button>
              </div>
            </div>

            <textarea
              value={jsonText}
              onChange={(e) => {
                setJsonText(e.target.value);
                setJsonError('');
              }}
              rows={4}
              placeholder='다른 데이터 수집 앱에서 생성한 JSON을 여기에 붙여넣으세요... (예: { "meta": {...}, "classes": [...], "teachers": [...], "subjects": [...], "assignments": [...] })'
              className="w-full p-2.5 font-mono text-[11px] bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
            />

            {jsonError && (
              <div className="flex items-center gap-1.5 text-rose-700 font-semibold">
                <AlertTriangle className="w-3.5 h-3.5" /> {jsonError}
              </div>
            )}

            <div className="flex items-center justify-between">
              <span className="text-[10px] text-slate-500">
                ※ 상단 [불러오기 ▾]에서도 `.json` 파일을 직접 업로드할 수 있습니다.
              </span>
              <button
                onClick={handleApplyPastedJson}
                disabled={!jsonText.trim()}
                className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white font-bold rounded-lg flex items-center gap-1"
              >
                <Upload className="w-3.5 h-3.5" /> 붙여넣은 JSON 적용
              </button>
            </div>
          </div>
        </div>

        <div className="px-5 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-500">
          <span className="inline-flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> 초기화 직후 실수한 경우 상단 되돌리기(Ctrl+Z)로 복구 가능합니다.
          </span>
          <button
            onClick={onClose}
            className="px-3.5 py-1 bg-white border border-slate-300 rounded-lg font-bold text-slate-700 hover:bg-slate-100"
          >
            닫기
          </button>
        </div>
      </div>
    </div>
  );
};
