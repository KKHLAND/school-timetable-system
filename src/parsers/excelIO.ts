import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import type {
  TimetableProject,
  SchoolClass,
  Teacher,
  Subject,
  TeachingAssignment,
  SimultaneousGroup,
} from '../types/timetable';

/**
 * Parses Comcigan-format `교사별시수표.xlsx` (including `담임부담임` sheet if present)
 * and auto-detects high-school credit system (A~J) & split-class simultaneous groups.
 */
export async function importTeacherHoursExcel(
  buffer: ArrayBuffer,
  fileName: string
): Promise<TimetableProject> {
  const wb = XLSX.read(buffer, { type: 'array' });
  const sheetName =
    wb.SheetNames.find((n) => n.includes('교사별시수표') || n.includes('시수표')) ||
    wb.SheetNames[0];
  const ws = wb.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json<(string | number | null)[]>(ws, {
    header: 1,
    defval: null,
  });

  if (rows.length < 4) {
    throw new Error('교사별 시수표 형식이 올바르지 않습니다 (최소 4행 이상 필요).');
  }

  const titleRaw = String(rows[0]?.[0] || fileName.replace(/\.xlsx?$/i, '')).trim();
  const row2 = rows[1] || [];
  const row3 = rows[2] || [];

  // Parse grade & class columns from row2/row3 starting at col index 4 (E column)
  const classes: SchoolClass[] = [];
  const colToClassId = new Map<number, string>();
  let currentGrade = 1;

  for (let c = 4; c < Math.max(row2.length, row3.length); c++) {
    const gHeader = row2[c];
    if (gHeader !== null && gHeader !== undefined && String(gHeader).trim() !== '') {
      const gs = String(gHeader).trim();
      if (gs.includes('계') || gs.includes('합')) break;
      if (gs.includes('1')) currentGrade = 1;
      else if (gs.includes('2')) currentGrade = 2;
      else if (gs.includes('3')) currentGrade = 3;
    }
    const cRaw = row3[c];
    if (cRaw === null || cRaw === undefined || String(cRaw).trim() === '') continue;
    const cname = String(cRaw).trim();
    if (cname === '계' || cname === '합계') break;
    const num = Number(cname);
    const isStandard = Number.isInteger(num) && num >= 1 && num <= 20;
    const id = isStandard ? `${currentGrade}-${num}` : `${currentGrade}-${cname}`;
    const display = isStandard
      ? num < 10
        ? `${currentGrade}0${num}`
        : `${currentGrade}${num}`
      : cname;
    classes.push({
      id,
      grade: currentGrade,
      classNo: isStandard
        ? num
        : classes.filter((x) => x.grade === currentGrade).length + 1,
      name: display,
      shortName: cname,
      isSpecialClass: !isStandard,
      homeroomTeacher: '',
    });
    colToClassId.set(c, id);
  }

  // Optional `담임부담임` sheet
  const hrSheetName = wb.SheetNames.find((n) => n.includes('담임'));
  const homeroomMap = new Map<string, string>();
  if (hrSheetName) {
    const hrRows = XLSX.utils.sheet_to_json<(string | number | null)[]>(wb.Sheets[hrSheetName], {
      header: 1,
      defval: null,
    });
    for (let r = 2; r < hrRows.length; r++) {
      const clsKey = String(hrRows[r]?.[0] || '').trim();
      const tName = String(hrRows[r]?.[1] || '').trim();
      if (clsKey && tName) homeroomMap.set(clsKey, tName);
    }
    classes.forEach((cls) => {
      if (homeroomMap.has(cls.id)) cls.homeroomTeacher = homeroomMap.get(cls.id)!;
    });
  }

  const teachers: Teacher[] = [];
  const teacherMap = new Map<string, string>();
  const subjects: Subject[] = [];
  const subjectMap = new Map<string, string>();
  const assignments: TeachingAssignment[] = [];

  for (let r = 3; r < rows.length; r++) {
    const row = rows[r];
    if (!row) continue;
    const fullName = String(row[1] ?? '').trim();
    const shortName = String(row[2] ?? '').trim();
    const teacherName = String(row[3] ?? '').trim();
    if (!teacherName || (!fullName && !shortName)) continue;

    let teacherId = teacherMap.get(teacherName);
    if (!teacherId) {
      teacherId = `T${String(teachers.length + 1).padStart(3, '0')}`;
      teacherMap.set(teacherName, teacherId);
      teachers.push({
        id: teacherId,
        name: teacherName,
        isVirtual: teacherName.startsWith('가상'),
        homeroomClassId: classes.find((c) => c.homeroomTeacher === teacherName)?.id || '',
        maxDailyHours: 5,
        forbiddenSlots: [],
      });
    }

    const sFull = fullName || shortName;
    const sShort = shortName || fullName;
    const sKey = `${sFull}||${sShort}`;
    let subjectId = subjectMap.get(sKey);
    if (!subjectId) {
      subjectId = `S${String(subjects.length + 1).padStart(3, '0')}`;
      subjectMap.set(sKey, subjectId);
      subjects.push({ id: subjectId, fullName: sFull, shortName: sShort });
    }

    colToClassId.forEach((classId, colIdx) => {
      const val = row[colIdx];
      if (val === null || val === undefined || String(val).trim() === '') return;
      const hrs = Math.round(Number(val));
      if (!Number.isFinite(hrs) || hrs <= 0) return;
      assignments.push({
        id: `A${String(assignments.length + 1).padStart(4, '0')}`,
        teacherId: teacherId!,
        subjectId: subjectId!,
        classId,
        hours: hrs,
        consecutive: 1,
        specialRoomId: '',
        simultaneousGroupId: '',
      });
    });
  }

  // Auto-detect high-school credit system choice blocks (A~J prefix on Grade 2 & 3 subjects)
  const simultaneousGroups: SimultaneousGroup[] = [];
  const subjLookup = new Map(subjects.map((s) => [s.id, s]));
  for (const grade of [2, 3]) {
    const gCids = new Set(classes.filter((c) => c.grade === grade).map((c) => c.id));
    const byLetter = new Map<string, TeachingAssignment[]>();
    assignments.forEach((a) => {
      if (!gCids.has(a.classId)) return;
      const s = subjLookup.get(a.subjectId);
      if (!s) return;
      const m = s.shortName.match(/^([A-J]|II)(.+)$/);
      if (m) {
        const letter = m[1] === 'II' ? 'I' : m[1];
        const list = byLetter.get(letter) || [];
        list.push(a);
        byLetter.set(letter, list);
      }
    });
    Array.from(byLetter.keys())
      .sort()
      .forEach((letter) => {
        const list = byLetter.get(letter)!;
        if (list.length >= 2) {
          const gid = `SIM_G${grade}_${letter}`;
          const hrsByCls = new Map<string, number>();
          list.forEach((a) => hrsByCls.set(a.classId, (hrsByCls.get(a.classId) || 0) + a.hours));
          const maxHrs = Math.max(...Array.from(hrsByCls.values()));
          simultaneousGroups.push({
            id: gid,
            name: `${grade}학년 선택 ${letter}타임`,
            grade,
            hours: maxHrs,
            assignmentIds: list.map((a) => a.id),
          });
          list.forEach((a) => {
            a.simultaneousGroupId = gid;
          });
        }
      });
  }

  const yearMatch = titleRaw.match(/(20\d{2})/);
  const semMatch = titleRaw.match(/([12])학기/);

  return {
    meta: {
      id: `xlsx_${Date.now()}`,
      schoolName: '학교명 입력',
      region: '서울',
      year: yearMatch ? Number(yearMatch[1]) : 2026,
      semester: semMatch ? Number(semMatch[1]) : 2,
      title: titleRaw || '주간시간표',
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
    teachers,
    subjects,
    assignments,
    simultaneousGroups,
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
 * Exports Comcigan-compatible `전체시간표_주간시간표.xlsx` workbook
 * matching the exact 2-sheet structure (`전체시간표`, `주간시간표`) + `교사별시수표`.
 */
export function exportMasterAndWeeklyExcel(project: TimetableProject): void {
  const wb = XLSX.utils.book_new();
  const teacherMap = new Map(project.teachers.map((t) => [t.id, t]));
  const subjectMap = new Map(project.subjects.map((s) => [s.id, s]));
  const classMap = new Map(project.classes.map((c) => [c.id, c]));

  // Compute max periods per day across grades
  const maxPeriodsPerDay = [0, 1, 2, 3, 4].map((d) =>
    Math.max(
      ...Object.values(project.meta.dailyPeriodsByGrade).map((arr) => arr[d] || 6),
      6
    )
  );

  // --- Sheet 1: 전체시간표 ---
  const allRows: (string | number)[][] = [];
  allRows.push(['', `전체시간표 (${project.meta.year}학년도 ${project.meta.semester}학기)`]);
  const dayRow: (string | number)[] = ['요일'];
  const periodRow: (string | number)[] = ['학급'];
  const slotCols: { day: number; period: number }[] = [];
  project.meta.days.forEach((dName, dIdx) => {
    for (let p = 0; p < maxPeriodsPerDay[dIdx]; p++) {
      dayRow.push(dName);
      periodRow.push(p + 1);
      slotCols.push({ day: dIdx, period: p });
    }
  });
  allRows.push(dayRow, periodRow);

  const cellByClassSlot = new Map<string, string[]>();
  project.schedule.forEach((c) => {
    const key = `${c.classId}|${c.day}|${c.period}`;
    const s = subjectMap.get(c.subjectId)?.shortName || '';
    const t = teacherMap.get(c.teacherId)?.name || '';
    const arr = cellByClassSlot.get(key) || [];
    arr.push(`${s}\n${t}`);
    cellByClassSlot.set(key, arr);
  });

  project.classes.forEach((cls) => {
    const r: (string | number)[] = [cls.name];
    slotCols.forEach(({ day, period }) => {
      const vals = cellByClassSlot.get(`${cls.id}|${day}|${period}`);
      r.push(vals ? vals.join('\n') : '');
    });
    allRows.push(r);
  });

  const wsAll = XLSX.utils.aoa_to_sheet(allRows);
  XLSX.utils.book_append_sheet(wb, wsAll, '전체시간표');

  // --- Sheet 2: 주간시간표 (2 rows per teacher: Class row + Subject row) ---
  const wkRows: (string | number)[][] = [];
  wkRows.push(['', '', `주간시간표 (${project.meta.year}학년도 ${project.meta.semester}학기)`]);
  const wkDayRow: (string | number)[] = ['순', '교사명'];
  const wkPeriodRow: (string | number)[] = ['', ''];
  project.meta.days.forEach((dName, dIdx) => {
    for (let p = 0; p < maxPeriodsPerDay[dIdx]; p++) {
      wkDayRow.push(p === 0 ? dName : '');
      wkPeriodRow.push(p + 1);
    }
  });
  wkRows.push(wkDayRow, wkPeriodRow);

  const cellByTeacherSlot = new Map<string, { cls: string; subj: string }[]>();
  project.schedule.forEach((c) => {
    const key = `${c.teacherId}|${c.day}|${c.period}`;
    const clsName = classMap.get(c.classId)?.name || c.classId;
    const subjName = subjectMap.get(c.subjectId)?.shortName || '';
    const arr = cellByTeacherSlot.get(key) || [];
    arr.push({ cls: clsName, subj: subjName });
    cellByTeacherSlot.set(key, arr);
  });

  project.teachers.forEach((teacher, idx) => {
    const totalHours = project.assignments
      .filter((a) => a.teacherId === teacher.id)
      .reduce((sum, a) => sum + a.hours, 0);
    const topRow: (string | number)[] = [idx + 1, teacher.name];
    const botRow: (string | number)[] = ['', totalHours];
    slotCols.forEach(({ day, period }) => {
      const items = cellByTeacherSlot.get(`${teacher.id}|${day}|${period}`);
      if (items && items.length > 0) {
        topRow.push(items.map((x) => x.cls).join('/'));
        botRow.push(items.map((x) => x.subj).join('/'));
      } else {
        topRow.push('');
        botRow.push('');
      }
    });
    wkRows.push(topRow, botRow);
  });

  const wsWk = XLSX.utils.aoa_to_sheet(wkRows);
  XLSX.utils.book_append_sheet(wb, wsWk, '주간시간표');

  const safeTitle = `${project.meta.schoolName}_전체시간표_주간시간표_${project.meta.year}_${project.meta.semester}학기.xlsx`;
  XLSX.writeFile(wb, safeTitle);
}

/**
 * Exports NEIS 기초시간표 CSV files per class bundled in a single ZIP archive
 * matching Comcigan `NEIS출력` (`기초시간표(YYYY-S,G-C).csv`).
 */
export async function exportNeisCsvZip(project: TimetableProject): Promise<void> {
  const zip = new JSZip();
  const subjectMap = new Map(project.subjects.map((s) => [s.id, s]));
  const teacherMap = new Map(project.teachers.map((t) => [t.id, t]));

  const maxP = Math.max(
    ...Object.values(project.meta.dailyPeriodsByGrade).flat(),
    7
  );

  project.classes
    .filter((c) => !c.isSpecialClass)
    .forEach((cls) => {
      const lines: string[] = [];
      lines.push(['교시', ...project.meta.days].join(','));
      for (let p = 0; p < maxP; p++) {
        const cols: string[] = [`${p + 1}교시`];
        for (let d = 0; d < project.meta.days.length; d++) {
          const cell = project.schedule.find(
            (c) => c.classId === cls.id && c.day === d && c.period === p
          );
          if (cell) {
            const s = subjectMap.get(cell.subjectId)?.fullName || '';
            const t = teacherMap.get(cell.teacherId)?.name || '';
            cols.push(`"${s}(${t})"`);
          } else {
            cols.push('');
          }
        }
        lines.push(cols.join(','));
      }
      const csvContent = '\uFEFF' + lines.join('\r\n');
      const fname = `기초시간표(${project.meta.year}-${project.meta.semester},${cls.grade}-${cls.classNo}).csv`;
      zip.file(fname, csvContent);
    });

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `NEIS_기초시간표_${project.meta.year}_${project.meta.semester}학기.zip`;
  a.click();
  URL.revokeObjectURL(url);
}
