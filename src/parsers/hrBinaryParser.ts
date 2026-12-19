import JSZip from 'jszip';
import type {
  TimetableProject,
  SchoolClass,
  Teacher,
  Subject,
  TeachingAssignment,
  SimultaneousGroup,
  ScheduleCell,
} from '../types/timetable';

/**
 * REA Reverse-Engineered Comcigan `.hr` Binary Parser
 *
 * Verified against `dnjsanrrh_1.hr` & `dat/back/t/hour.hr*`:
 * - `.hr` container is a ZIP archive where `PK` (0x50 0x4B) signatures are obfuscated as `qz` (0x71 0x7A)
 *   for local headers (qz\x03\x04), central directory (qz\x01\x02), and EOCD (qz\x05\x06).
 * - `hour.hr` (9,305B): School name @0x1C (CP949), class counts @0x14..0x1A, daily periods `,67676,...`,
 *   20-byte fixed-width teacher names @3030, bell times @8909.
 * - `hour.hrj`: Line 1 = `^`-delimited full subject names (1-based), Line 2 = `^`-delimited short names.
 * - `hour.hrb`: `$`-delimited teacher entries: `total^subjId_grade_c1_c2_...`.
 * - `hour.hrd` (36,288B = 4,536 * 8B): 3D schedule grid `classIdx * 63 + period * 7 + day`,
 *   int32 cell value = `subjectId * 1000 + teacherId`.
 * - `hour.hre` (79,200B = 200 * 396B): Simultaneous class blocks (198 int16s/record).
 */

const cp949 = new TextDecoder('euc-kr');

function decodeCP949(bytes: Uint8Array): string {
  return cp949.decode(bytes).replace(/\0/g, '').trim();
}

function unObfuscateHrToZip(buffer: ArrayBuffer): Uint8Array {
  const bytes = new Uint8Array(buffer.slice(0));
  for (let i = 0; i < bytes.length - 3; i++) {
    if (
      bytes[i] === 0x71 &&
      bytes[i + 1] === 0x7a &&
      ((bytes[i + 2] === 0x03 && bytes[i + 3] === 0x04) ||
        (bytes[i + 2] === 0x01 && bytes[i + 3] === 0x02) ||
        (bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06))
    ) {
      bytes[i] = 0x50; // 'P'
      bytes[i + 1] = 0x4b; // 'K'
    }
  }
  return bytes;
}

export async function parseComciganHrFile(
  buffer: ArrayBuffer,
  fileName: string
): Promise<TimetableProject> {
  const zipBytes = unObfuscateHrToZip(buffer);
  const zip = await JSZip.loadAsync(zipBytes);

  const hrBuf = await zip.file('hour.hr')?.async('uint8array');
  const hrbBuf = await zip.file('hour.hrb')?.async('uint8array');
  const hrdBuf = await zip.file('hour.hrd')?.async('uint8array');
  const hreBuf = await zip.file('hour.hre')?.async('uint8array');
  const hrjBuf = await zip.file('hour.hrj')?.async('uint8array');

  if (!hrBuf || !hrjBuf) {
    throw new Error('유효한 컴시간 .hr 파일이 아닙니다 (hour.hr 또는 hour.hrj 누락).');
  }

  const dv = new DataView(hrBuf.buffer, hrBuf.byteOffset, hrBuf.byteLength);
  const g1Count = dv.getUint16(0x16, true) || 8;
  const g2Count = dv.getUint16(0x18, true) || 8;
  const g3Count = dv.getUint16(0x1a, true) || 8;
  const schoolName = decodeCP949(hrBuf.slice(0x1c, 0x1c + 60)) || '불러온 학교';

  // Extract daily periods string e.g. ,67676,67676,67676
  const fullHrText = decodeCP949(hrBuf.slice(0x100, 0x200));
  const dpMatch = fullHrText.match(/,(\d{5}),(\d{5}),(\d{5})/);
  const parseDigits = (s: string) => s.split('').map((d) => Math.max(1, Math.min(8, Number(d) || 6)));
  const dailyPeriodsByGrade: Record<string, number[]> = {
    '1': dpMatch ? parseDigits(dpMatch[1]) : [6, 7, 6, 7, 6],
    '2': dpMatch ? parseDigits(dpMatch[2]) : [6, 7, 6, 7, 6],
    '3': dpMatch ? parseDigits(dpMatch[3]) : [6, 7, 6, 7, 6],
  };

  // Extract bell times around offset 8909
  const bellRaw = decodeCP949(hrBuf.slice(8890, Math.min(hrBuf.length, 9290)));
  const bellMatches = bellRaw.match(/\d{2}:\d{2}-\d{2}:\d{2}/g);
  const bellTimes =
    bellMatches && bellMatches.length >= 5
      ? bellMatches.slice(0, 7)
      : [
          '08:20-09:10',
          '09:20-10:10',
          '10:20-11:10',
          '11:20-12:10',
          '13:10-14:00',
          '14:10-15:00',
          '15:10-16:00',
        ];

  // Extract teachers (fixed-width 20 bytes CP949 starting at offset 3030)
  const teachers: Teacher[] = [];
  const teacherByIdx = new Map<number, Teacher>();
  const tStart = 3030;
  for (let i = 0; i < 180; i++) {
    const off = tStart + i * 20;
    if (off + 20 > hrBuf.length) break;
    const name = decodeCP949(hrBuf.slice(off, off + 20));
    if (!name) break;
    const t: Teacher = {
      id: `T${String(i + 1).padStart(3, '0')}`,
      name,
      isVirtual: name.startsWith('가상'),
      homeroomClassId: '',
      maxDailyHours: 5,
      forbiddenSlots: [],
    };
    teachers.push(t);
    teacherByIdx.set(i + 1, t);
  }

  // Build classes for grades 1, 2, 3
  const classes: SchoolClass[] = [];
  const classByGradeNo = new Map<string, SchoolClass>();
  const gradeCounts = [
    { grade: 1, count: g1Count },
    { grade: 2, count: g2Count },
    { grade: 3, count: g3Count },
  ];
  for (const { grade, count } of gradeCounts) {
    for (let c = 1; c <= count; c++) {
      const id = `${grade}-${c}`;
      const name = c <= 9 ? `${grade}0${c}` : `${grade}-${c}`;
      const cls: SchoolClass = {
        id,
        grade,
        classNo: c,
        name,
        shortName: String(c),
        isSpecialClass: c > 8,
        homeroomTeacher: '',
      };
      classes.push(cls);
      classByGradeNo.set(id, cls);
    }
  }

  // Parse hour.hrj (subjects)
  const hrjText = decodeCP949(hrjBuf);
  const hrjLines = hrjText.split(/\r?\n/);
  const fullSubjParts = (hrjLines[0] || '').split('^');
  const shortSubjParts = (hrjLines[1] || '').split('^');
  const subjects: Subject[] = [];
  const subjByIdx = new Map<number, Subject>();
  const maxSubj = Math.max(fullSubjParts.length, shortSubjParts.length) - 1;
  for (let i = 1; i <= maxSubj; i++) {
    const fullName = (fullSubjParts[i] || shortSubjParts[i] || `과목${i}`).trim();
    const shortName = (shortSubjParts[i] || fullSubjParts[i] || `과목${i}`).trim();
    if (!fullName && !shortName) continue;
    const s: Subject = {
      id: `S${String(i).padStart(3, '0')}`,
      fullName,
      shortName,
    };
    subjects.push(s);
    subjByIdx.set(i, s);
  }

  // Parse hour.hrb (teacher-subject-class assignments)
  const assignments: TeachingAssignment[] = [];
  const assignMap = new Map<string, TeachingAssignment>();
  if (hrbBuf) {
    const hrbText = decodeCP949(hrbBuf);
    const teacherEntries = hrbText.split('$').slice(1);
    teacherEntries.forEach((entry, tIdxZero) => {
      const teacher = teacherByIdx.get(tIdxZero + 1);
      if (!teacher) return;
      const chunks = entry.split('^').slice(1);
      chunks.forEach((chunk) => {
        const nums = chunk.split('_').map((x) => parseInt(x, 10) || 0);
        if (nums.length < 3) return;
        const subjIdx = nums[0];
        const grade = nums[1];
        const subj = subjByIdx.get(subjIdx);
        if (!subj || grade < 1 || grade > 3) return;
        for (let c = 2; c < nums.length; c++) {
          const hrs = nums[c];
          if (hrs > 0) {
            const classNo = c - 1;
            const cid = `${grade}-${classNo}`;
            if (!classByGradeNo.has(cid)) {
              const newCls: SchoolClass = {
                id: cid,
                grade,
                classNo,
                name: `${grade}-${classNo}`,
                shortName: String(classNo),
                isSpecialClass: true,
                homeroomTeacher: '',
              };
              classes.push(newCls);
              classByGradeNo.set(cid, newCls);
            }
            const a: TeachingAssignment = {
              id: `A${String(assignments.length + 1).padStart(4, '0')}`,
              teacherId: teacher.id,
              subjectId: subj.id,
              classId: cid,
              hours: hrs,
              consecutive: 1,
              specialRoomId: '',
              simultaneousGroupId: '',
            };
            assignments.push(a);
            assignMap.set(`${cid}|${subj.id}|${teacher.id}`, a);
          }
        }
      });
    });
  }

  // Parse hour.hre (simultaneous class blocks: 200 records * 396 bytes)
  const simultaneousGroups: SimultaneousGroup[] = [];
  if (hreBuf && hreBuf.byteLength >= 396) {
    const hreView = new DataView(hreBuf.buffer, hreBuf.byteOffset, hreBuf.byteLength);
    const totalRecs = Math.floor(hreBuf.byteLength / 396);
    for (let rec = 0; rec < totalRecs; rec++) {
      const baseInt = rec * 198;
      const cnt = hreView.getInt16(baseInt * 2, true);
      if (cnt <= 1 || cnt > 30) continue;
      const hrs = hreView.getInt16((baseInt + 1) * 2, true) || 1;
      const groupNo = hreView.getInt16((baseInt + 3) * 2, true) || rec + 1;
      const label = decodeCP949(hreBuf.slice((baseInt + 183) * 2, (baseInt + 198) * 2));
      const memberIds: string[] = [];
      let mainGrade = 1;
      for (let m = 0; m < cnt; m++) {
        const g = hreView.getInt16((baseInt + 32 + m) * 2, true);
        const c = hreView.getInt16((baseInt + 63 + m) * 2, true);
        const s = hreView.getInt16((baseInt + 94 + m) * 2, true);
        const t = hreView.getInt16((baseInt + 125 + m) * 2, true);
        if (m === 0) mainGrade = g || 1;
        const subj = subjByIdx.get(s);
        const teacher = teacherByIdx.get(t);
        if (subj && teacher) {
          const key = `${g}-${c}|${subj.id}|${teacher.id}`;
          const found = assignMap.get(key);
          if (found) memberIds.push(found.id);
        }
      }
      if (memberIds.length >= 2) {
        const gid = `SIM_HR_${rec + 1}`;
        simultaneousGroups.push({
          id: gid,
          name: label || `${mainGrade}학년 동시수업 #${groupNo}`,
          grade: mainGrade,
          hours: hrs,
          assignmentIds: memberIds,
        });
        memberIds.forEach((aid) => {
          const a = assignments.find((x) => x.id === aid);
          if (a && !a.simultaneousGroupId) a.simultaneousGroupId = gid;
        });
      }
    }
  }

  // Parse hour.hrd (3D schedule grid: 4,536 slots of 8 bytes)
  const schedule: ScheduleCell[] = [];
  if (hrdBuf && hrdBuf.byteLength >= 8) {
    const hrdView = new DataView(hrdBuf.buffer, hrdBuf.byteOffset, hrdBuf.byteLength);
    const totalSlots = Math.floor(hrdBuf.byteLength / 8);
    // Comcigan maps linear class index across grades (0-based in classes array)
    for (let idx = 0; idx < totalSlots; idx++) {
      const val = hrdView.getInt32(idx * 8, true);
      if (val <= 0) continue;
      const classIdx = Math.floor(idx / 63);
      const rem = idx % 63;
      const period = Math.floor(rem / 7) - 1; // 1-based in file
      const day = (rem % 7) - 1; // 1-based Mon=1..Fri=5
      if (day < 0 || day > 4 || period < 0 || period > 7) continue;
      const cls = classes[classIdx];
      if (!cls) continue;
      const sIdx = Math.floor(val / 1000);
      const tIdx = val % 1000;
      const subj = subjByIdx.get(sIdx);
      const teacher = teacherByIdx.get(tIdx);
      if (!subj || !teacher) continue;
      const matched = assignMap.get(`${cls.id}|${subj.id}|${teacher.id}`);
      schedule.push({
        id: `C_${cls.id}_${day}_${period}_${schedule.length}`,
        classId: cls.id,
        day,
        period,
        teacherId: teacher.id,
        subjectId: subj.id,
        assignmentId: matched ? matched.id : `HR_${sIdx}_${tIdx}`,
      });
    }
  }

  return {
    meta: {
      id: `hr_${fileName.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_')}`,
      schoolName,
      region: '서울',
      year: 2026,
      semester: 2,
      title: `${schoolName} (${fileName})`,
      days: ['월', '화', '수', '목', '금'],
      dailyPeriodsByGrade,
      lunchAfterPeriod: 4,
      bellTimes,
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
    schedule,
    updatedAt: new Date().toISOString(),
    version: 1,
  };
}
