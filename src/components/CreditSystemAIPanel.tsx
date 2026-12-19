import React, { useState, useMemo } from 'react';
import {
  Sparkles,
  Brain,
  Layers,
  GitCompare,
  Lock,
  Wand2,
  Send,
  CheckCircle2,
  AlertTriangle,
  KeyRound,
  ArrowRight,
  Users,
  Sun,
  ShieldAlert,
} from 'lucide-react';
import type { TimetableProject } from '../types/timetable';
import {
  analyzeCreditSystemStructure,
  anchorElectiveBlocksOnly,
  polishCommonAndQuality,
  generateCreditSystemCandidates,
  executeAINaturalCommand,
  type AICandidatePlan,
} from '../engine/creditSystemAI';
import { runComciganAutoSolver, DEFAULT_SOLVER_OPTIONS } from '../engine/solver';

interface Props {
  project: TimetableProject;
  onApplyProject: (next: TimetableProject, toastMsg: string) => void;
  onJumpToTeacher: (teacherId: string) => void;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'ai';
  text: string;
}

const GEMINI_KEY_STORAGE = 'comcigan_web_v1_gemini_key';

export const CreditSystemAIPanel: React.FC<Props> = ({
  project,
  onApplyProject,
  onJumpToTeacher,
}) => {
  const diag = useMemo(() => analyzeCreditSystemStructure(project), [project]);

  const [busyMsg, setBusyMsg] = useState<string>('');
  const [candidates, setCandidates] = useState<AICandidatePlan[]>([]);
  const [prompt, setPrompt] = useState('');
  const [showKeyConfig, setShowKeyConfig] = useState(false);
  const [geminiKey, setGeminiKey] = useState<string>(() => {
    try {
      return localStorage.getItem(GEMINI_KEY_STORAGE) || '';
    } catch {
      return '';
    }
  });
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'ai',
      text: `안녕하세요! 고교학점제 AI 시간표 코파일럿입니다.\n현재 시간표는 공통과목 ${diag.commonRatio}% (${diag.commonHours}h) + 개방형 선택과목 ${diag.electiveRatio}% (${diag.electiveHours}h, ${diag.blockCount}개 타임블록)이 혼합된 구조입니다.\n아래 원클릭 워크플로우나 자연어 명령으로 시간표를 빠르게 설계해 보세요!`,
    },
  ]);

  const appendChat = (role: 'user' | 'ai', text: string) => {
    setMessages((prev) => [...prev, { id: `${Date.now()}_${Math.random()}`, role, text }]);
  };

  const handleSaveKey = (val: string) => {
    setGeminiKey(val);
    try {
      if (val.trim()) localStorage.setItem(GEMINI_KEY_STORAGE, val.trim());
      else localStorage.removeItem(GEMINI_KEY_STORAGE);
    } catch {
      // ignore
    }
  };

  // Guided 4-Step High School Credit System Actions
  const handleStep1AnchorElectives = async () => {
    setBusyMsg('1단계: 개방형 선택과목(A~J 타임블록) 충돌 없이 앵커링 및 잠금 중...');
    const res = await anchorElectiveBlocksOnly(project, true);
    setBusyMsg('');
    onApplyProject(
      res.project,
      `개방형 선택타임 ${res.placedBlocks}개 (${res.placedCells}시수) 우선 배치 + 잠금(🔒) 완료!`
    );
    appendChat(
      'ai',
      `[1단계 완료] 개방형 선택과목 ${res.placedBlocks}개 타임블록(${res.placedCells}시수)을 충돌 없이 선배치하고 자동 잠금(🔒)했습니다. 이제 2단계 '공통과목 채우기'를 눌러 나머지 수업을 채우세요.`
    );
  };

  const handleStep2FillCommon = async () => {
    setBusyMsg('2단계: 선택타임(잠금)을 유지한 채 공통과목 자동 배정 중...');
    const res = await runComciganAutoSolver(project, {
      ...DEFAULT_SOLVER_OPTIONS,
      keepExisting: true,
      optimizePasses: 300,
    });
    setBusyMsg('');
    onApplyProject(
      res.project,
      `공통과목 배정 완료! (${res.assigned}/${res.total}시수, 미배정 ${res.total - res.assigned}h)`
    );
    appendChat(
      'ai',
      `[2단계 완료] 선택타임을 유지한 채 공통과목을 자동 배정했습니다. 결과: ${res.assigned}/${res.total}시수 (미배정 ${res.total - res.assigned}시간).`
    );
  };

  const handleStep3Polish = () => {
    setBusyMsg('3단계: 공통과목 오전 우선 배치 + 4연강/점심연강/중복 해소 중...');
    setTimeout(() => {
      const res = polishCommonAndQuality(project, { preferMorningCommon: true, passes: 1000 });
      setBusyMsg('');
      onApplyProject(
        res.project,
        `AI 품질 폴리싱 완료! (${res.improvedMoves}회 개선 · ${res.beforeScore}점 → ${res.afterScore}점)`
      );
      appendChat(
        'ai',
        `[3단계 완료] 선택타임은 그대로 두고 공통과목 오전 배치 및 연강·중복 해소를 ${res.improvedMoves}회 수행했습니다. (종합 점수 ${res.beforeScore}점 → ${res.afterScore}점)`
      );
    }, 30);
  };

  const handleGenerateCandidates = async () => {
    setBusyMsg('고교학점제 AI 3가지 전략 후보안 생성 중...');
    const list = await generateCreditSystemCandidates(project, (m) => setBusyMsg(m));
    setCandidates(list);
    setBusyMsg('');
    appendChat(
      'ai',
      `3가지 전략 후보안 생성 완료! 최고점: ${list[0].strategyName} (${list[0].overallScore}점 · ${list[0].assigned}/${list[0].total}시수). 아래 비교 카드에서 원하는 안을 선택해 즉시 적용하세요.`
    );
  };

  const handleSendCommand = async (customText?: string) => {
    const text = (customText ?? prompt).trim();
    if (!text || busyMsg) return;
    if (!customText) setPrompt('');
    appendChat('user', text);
    setBusyMsg('AI 명령 분석 및 실행 중...');
    const res = await executeAINaturalCommand(project, text, geminiKey);
    setBusyMsg('');
    appendChat('ai', res.reply);
    if (res.candidates) setCandidates(res.candidates);
    if (res.updatedProject) {
      onApplyProject(res.updatedProject, 'AI 명령이 시간표에 반영되었습니다 (Ctrl+Z로 되돌리기 가능)');
    }
  };

  const quickPrompts = [
    '후보안 3개 만들어서 비교해 줘',
    '선택과목 타임 먼저 배정하고 잠금해 줘',
    '미배정 시수 모두 채워 줘',
    '공통과목 오전에 배치하고 점심 연강 줄여 줘',
    '선택과목 잠금 해제해 줘',
  ];

  return (
    <div className="space-y-4">
      {/* Top Hero Banner + Overall AI Score */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-violet-950 text-white rounded-2xl p-5 shadow-md border border-indigo-800/60">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-indigo-500/30 border border-indigo-400/40 text-xs font-bold text-indigo-200">
                <Brain className="w-3.5 h-3.5" /> 고교학점제 AI 코파일럿
              </span>
              <span className="text-xs text-emerald-300 font-semibold">
                {geminiKey ? '● 내장 AI 엔진 + Gemini 2.5 Flash 연결됨' : '● 내장 AI 최적화 엔진 가동 중 (API 키 불필요)'}
              </span>
            </div>
            <h2 className="text-lg sm:text-xl font-extrabold">
              공통과목(학급고정) + 개방형 선택과목(A~J 타임) 혼합 시간표 AI 설계실
            </h2>
            <p className="text-xs text-slate-300">
              선택타임 뼈대 고정 → 공통과목 자동 채우기 → 3가지 전략 후보안 비교 → 자연어 제약조건 실행까지 한 번에 해결합니다.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div className="bg-white/10 backdrop-blur-xs rounded-xl px-4 py-2.5 text-center border border-white/15">
              <div className="text-[10px] text-indigo-200 font-semibold">종합 품질 점수</div>
              <div className="text-2xl font-black text-emerald-300">{diag.overallScore}점</div>
            </div>
            <button
              onClick={() => setShowKeyConfig((v) => !v)}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold border border-white/15"
              title="선택 사항: Gemini API 키를 연결하면 심층 자연어 상담도 가능합니다"
            >
              <KeyRound className="w-4 h-4 text-amber-300" />
              Gemini 연동
            </button>
          </div>
        </div>

        {showKeyConfig && (
          <div className="mt-4 pt-3 border-t border-white/15 flex flex-wrap items-center gap-2 text-xs">
            <span className="text-indigo-200 font-semibold">선택적 Gemini API Key (브라우저 로컬 전용 저장):</span>
            <input
              type="password"
              value={geminiKey}
              onChange={(e) => handleSaveKey(e.target.value)}
              placeholder="AIza... (비워두면 내장 AI 엔진으로 100% 무료 동작)"
              className="flex-1 min-w-[240px] px-3 py-1.5 rounded-lg bg-slate-900/80 border border-indigo-400/40 text-white placeholder:text-slate-400"
            />
            {geminiKey && (
              <button
                onClick={() => handleSaveKey('')}
                className="px-2.5 py-1.5 rounded-lg bg-rose-600/80 hover:bg-rose-600 text-white"
              >
                키 삭제
              </button>
            )}
          </div>
        )}
      </div>

      {/* Busy Progress Banner */}
      {busyMsg && (
        <div className="bg-indigo-600 text-white rounded-xl px-4 py-3 flex items-center gap-3 shadow-sm animate-pulse text-sm font-bold">
          <Sparkles className="w-5 h-5 shrink-0" />
          <span>{busyMsg}</span>
        </div>
      )}

      {/* 4-Step Guided High-School Credit System Workflow */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        <button
          onClick={handleStep1AnchorElectives}
          disabled={Boolean(busyMsg)}
          className="text-left bg-white hover:bg-indigo-50/60 border border-slate-200 hover:border-indigo-400 rounded-xl p-4 shadow-xs transition group"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-extrabold px-2 py-0.5 rounded bg-indigo-100 text-indigo-700">
              STEP 1 · 뼈대 세우기
            </span>
            <Lock className="w-4 h-4 text-indigo-500 group-hover:scale-110 transition" />
          </div>
          <div className="font-bold text-sm text-slate-900">개방형 선택타임 선배치 + 잠금</div>
          <p className="text-xs text-slate-500 mt-1">
            {diag.blockCount}개 선택타임(A~J·이동수업)만 먼저 충돌 없이 배치하고 자동 잠금(🔒)합니다.
          </p>
        </button>

        <button
          onClick={handleStep2FillCommon}
          disabled={Boolean(busyMsg)}
          className="text-left bg-white hover:bg-emerald-50/60 border border-slate-200 hover:border-emerald-400 rounded-xl p-4 shadow-xs transition group"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-extrabold px-2 py-0.5 rounded bg-emerald-100 text-emerald-700">
              STEP 2 · 공통 채우기
            </span>
            <Wand2 className="w-4 h-4 text-emerald-600 group-hover:scale-110 transition" />
          </div>
          <div className="font-bold text-sm text-slate-900">공통과목 자동 끼워 맞추기</div>
          <p className="text-xs text-slate-500 mt-1">
            고정된 선택타임 사이사이 빈 교시에 공통과목({diag.commonHours}시수)을 충돌 0건으로 채웁니다.
          </p>
        </button>

        <button
          onClick={handleStep3Polish}
          disabled={Boolean(busyMsg)}
          className="text-left bg-white hover:bg-amber-50/60 border border-slate-200 hover:border-amber-400 rounded-xl p-4 shadow-xs transition group"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-extrabold px-2 py-0.5 rounded bg-amber-100 text-amber-800">
              STEP 3 · 품질 다듬기
            </span>
            <Sun className="w-4 h-4 text-amber-600 group-hover:scale-110 transition" />
          </div>
          <div className="font-bold text-sm text-slate-900">공통 오전 우선 · 연강/중복 해소</div>
          <p className="text-xs text-slate-500 mt-1">
            선택타임은 건드리지 않고 국·영·수 오전 배치율↑, 동일과목 중복·4연강·점심연강을 줄입니다.
          </p>
        </button>

        <button
          onClick={handleGenerateCandidates}
          disabled={Boolean(busyMsg)}
          className="text-left bg-gradient-to-br from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 text-white rounded-xl p-4 shadow-sm transition group"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-extrabold px-2 py-0.5 rounded bg-white/20 text-white">
              ALL-IN-ONE · 추천
            </span>
            <GitCompare className="w-4 h-4 text-indigo-100 group-hover:scale-110 transition" />
          </div>
          <div className="font-bold text-sm">AI 3가지 전략 후보안 동시 비교</div>
          <p className="text-xs text-indigo-100 mt-1">
            균형형 / 공통오전집중형 / 교사피로도최소화형 3안을 자동 생성해 점수 비교 후 원클릭 적용!
          </p>
        </button>
      </div>

      {/* Multi-Candidate Comparison Cards (when generated) */}
      {candidates.length > 0 && (
        <div className="bg-white rounded-2xl border border-indigo-200 p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-extrabold text-sm text-indigo-950 flex items-center gap-2">
              <GitCompare className="w-4 h-4 text-indigo-600" /> AI 생성 후보안 비교 (점수순 정렬)
            </h3>
            <span className="text-xs text-slate-500">적용 후 언제든 Ctrl+Z로 되돌릴 수 있습니다</span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            {candidates.map((cand, idx) => (
              <div
                key={cand.id}
                className={`rounded-xl border p-4 flex flex-col justify-between ${
                  idx === 0
                    ? 'border-indigo-500 bg-indigo-50/40 ring-2 ring-indigo-200'
                    : 'border-slate-200 bg-slate-50/50'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="font-extrabold text-sm text-slate-900">{cand.strategyName}</span>
                    <span className="px-2 py-0.5 rounded-full bg-indigo-600 text-white text-xs font-black">
                      {cand.overallScore}점
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 mb-3">{cand.tagline}</p>

                  <div className="grid grid-cols-2 gap-1.5 text-xs mb-3">
                    <div className="bg-white rounded-lg px-2.5 py-1.5 border border-slate-200">
                      <div className="text-[10px] text-slate-400">배정 완료</div>
                      <div className="font-bold text-emerald-700">
                        {cand.assigned}/{cand.total}시수
                      </div>
                    </div>
                    <div className="bg-white rounded-lg px-2.5 py-1.5 border border-slate-200">
                      <div className="text-[10px] text-slate-400">하드 충돌</div>
                      <div className={`font-bold ${cand.hardErrors === 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                        {cand.hardErrors}건
                      </div>
                    </div>
                    <div className="bg-white rounded-lg px-2.5 py-1.5 border border-slate-200">
                      <div className="text-[10px] text-slate-400">공통 오전비율</div>
                      <div className="font-bold text-indigo-700">{cand.morningCommonRatio}%</div>
                    </div>
                    <div className="bg-white rounded-lg px-2.5 py-1.5 border border-slate-200">
                      <div className="text-[10px] text-slate-400">중복 / 4연강 / 점심</div>
                      <div className="font-bold text-slate-700">
                        {cand.sameSubjectSameDay} / {cand.consecutive4} / {cand.lunchBridge}
                      </div>
                    </div>
                  </div>
                </div>

                <button
                  onClick={() =>
                    onApplyProject(
                      cand.project,
                      `'${cand.strategyName}' (${cand.overallScore}점) 시간표를 적용했습니다!`
                    )
                  }
                  className={`w-full py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition ${
                    idx === 0
                      ? 'bg-indigo-600 hover:bg-indigo-700 text-white'
                      : 'bg-slate-800 hover:bg-slate-700 text-white'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> 이 후보안 시간표에 적용
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Split: Left Structural Insights + Right AI Chat Copilot */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: High School Credit System Structure & Bottleneck Intelligence */}
        <div className="lg:col-span-7 space-y-4">
          {/* Common vs Elective Ratio Bar */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-slate-800 flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-indigo-600" /> 공통과목 vs 개방형 선택과목 구조 진단
              </h3>
              <span className="text-xs text-slate-500">
                공통 오전비율 <strong className="text-indigo-700">{diag.morningCommonRatio}%</strong> · 선택타임 분산도{' '}
                <strong className="text-emerald-700">{diag.electiveSpreadScore}%</strong>
              </span>
            </div>
            <div className="w-full h-4 rounded-full overflow-hidden flex bg-slate-100">
              <div
                style={{ width: `${diag.commonRatio}%` }}
                className="bg-sky-500 h-full flex items-center justify-center text-[10px] font-bold text-white"
              >
                공통 {diag.commonRatio}%
              </div>
              <div
                style={{ width: `${diag.electiveRatio}%` }}
                className="bg-indigo-600 h-full flex items-center justify-center text-[10px] font-bold text-white"
              >
                개방형 선택 {diag.electiveRatio}%
              </div>
            </div>
            <div className="flex justify-between text-xs text-slate-600">
              <span>공통/일반 학급고정 수업: <strong>{diag.commonHours}시수</strong></span>
              <span>개방형 선택/동시 타임블록({diag.blockCount}개): <strong>{diag.electiveHours}시수</strong></span>
            </div>
          </div>

          {/* Bottleneck Teachers (Mixed Common + Elective Teachers) */}
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-bold text-xs sm:text-sm text-slate-800 flex items-center gap-1.5">
                <Users className="w-4 h-4 text-rose-500" /> 고교학점제 핵심 병목 교사 TOP 8 (공통+선택 겸임)
              </h3>
              <span className="text-[11px] text-slate-500">클릭 시 주간판으로 이동</span>
            </div>
            <div className="divide-y divide-slate-100">
              {diag.bottleneckTeachers.map((bt, idx) => (
                <button
                  key={bt.teacherId}
                  onClick={() => onJumpToTeacher(bt.teacherId)}
                  className="w-full px-4 py-2 flex items-center justify-between hover:bg-indigo-50/50 text-xs transition"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-slate-100 text-slate-600 font-bold flex items-center justify-center text-[10px]">
                      {idx + 1}
                    </span>
                    <span className="font-bold text-slate-900">{bt.teacherName}</span>
                    {bt.commonHours > 0 && bt.electiveHours > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 text-[10px] font-semibold">
                        공통+선택 겸임
                      </span>
                    )}
                    {bt.forbiddenCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 text-[10px] font-semibold">
                        금지 {bt.forbiddenCount}교시
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 text-slate-600">
                    <span>공통 <strong>{bt.commonHours}h</strong></span>
                    <span>선택 <strong>{bt.electiveHours}h</strong> ({bt.blockCount}타임)</span>
                    <ArrowRight className="w-3.5 h-3.5 text-indigo-500" />
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Simultaneous Block Conflict Graph */}
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-bold text-xs sm:text-sm text-slate-800 flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 text-amber-600" /> 선택타임 간 동시배치 불가 충돌 쌍 ({diag.blockConflicts.length}쌍)
              </h3>
              <span className="text-[11px] text-slate-500">겹치는 교사가 있어 같은 교시 배치 불가</span>
            </div>
            <div className="divide-y divide-slate-100 max-h-56 overflow-auto">
              {diag.blockConflicts.slice(0, 12).map((c, idx) => (
                <div key={idx} className="px-4 py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="font-semibold text-slate-800">
                    <span className="text-indigo-700">{c.groupAName}</span>
                    <span className="mx-1.5 text-slate-400">↔</span>
                    <span className="text-violet-700">{c.groupBName}</span>
                  </div>
                  <div className="text-[11px] text-amber-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 truncate max-w-[240px]">
                    공유 교사({c.sharedTeachers.length}명): {c.sharedTeachers.join(', ')}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Interactive AI Natural Language Command & Advisory Chat */}
        <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200 shadow-xs flex flex-col h-[580px] overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-indigo-600" />
              <span className="font-bold text-sm text-slate-800">AI 자연어 시간표 지시 · 상담</span>
            </div>
            <span className="text-[10px] text-slate-500">한국어 명령 즉시 실행</span>
          </div>

          {/* Chat Feed */}
          <div className="flex-1 overflow-auto p-3.5 space-y-3 bg-slate-50/40">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-line shadow-2xs ${
                    m.role === 'user'
                      ? 'bg-indigo-600 text-white rounded-br-sm'
                      : 'bg-white border border-slate-200 text-slate-800 rounded-bl-sm'
                  }`}
                >
                  {m.text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
                    part.startsWith('**') && part.endsWith('**') ? (
                      <strong key={i} className="font-bold">
                        {part.slice(2, -2)}
                      </strong>
                    ) : (
                      <React.Fragment key={i}>{part}</React.Fragment>
                    )
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Quick Action Chips */}
          <div className="px-3 py-2 bg-white border-t border-slate-100 flex flex-wrap gap-1.5">
            {quickPrompts.map((qp) => (
              <button
                key={qp}
                onClick={() => handleSendCommand(qp)}
                disabled={Boolean(busyMsg)}
                className="text-[11px] px-2.5 py-1 rounded-full bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-medium border border-indigo-200/70 transition"
              >
                {qp}
              </button>
            ))}
          </div>

          {/* Input Box */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSendCommand();
            }}
            className="p-3 bg-white border-t border-slate-200 flex items-center gap-2"
          >
            <input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder='예: "이춘신 수요일 오후 비워줘" 또는 "후보안 3개 비교"'
              className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
            />
            <button
              type="submit"
              disabled={Boolean(busyMsg) || !prompt.trim()}
              className="p-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white rounded-xl transition"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
