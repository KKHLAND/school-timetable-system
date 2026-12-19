import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getFirestore,
  collection,
  doc,
  getDocs,
  getDoc,
  setDoc,
  deleteDoc,
  query,
  orderBy,
  limit,
} from 'firebase/firestore';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  type User,
} from 'firebase/auth';
import type { TimetableProject, SnapshotRecord } from '../types/timetable';

// User-provided Firebase configuration for project gen-lang-client-0187740097
// NOTE: All data is strictly isolated under collection `comcigan_timetable_v1_projects`
// so existing app collections and documents are NEVER read, modified, or deleted.
const firebaseConfig = {
  apiKey: "AIzaSyDdSfCFheckS4AUZs3Grfa4w8j6mdf8ojQ",
  authDomain: "gen-lang-client-0187740097.firebaseapp.com",
  projectId: "gen-lang-client-0187740097",
  storageBucket: "gen-lang-client-0187740097.firebasestorage.app",
  messagingSenderId: "501356800197",
  appId: "1:501356800197:web:e0afd31511a218f1c4a8ac",
  measurementId: "G-2WGE03850R",
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const auth = getAuth(app);

// Strictly isolated collection namespace — zero collision with existing apps
export const ISOLATED_COLLECTION = 'comcigan_timetable_v1_projects';
const LOCAL_STORAGE_KEY = 'comcigan_web_v1_current_project';
const LOCAL_SNAPSHOTS_KEY = 'comcigan_web_v1_snapshots';

export interface CloudProjectSummary {
  id: string;
  title: string;
  schoolName: string;
  year: number;
  semester: number;
  updatedAt: string;
  cellCount: number;
}

export type CloudSyncStatus = 'idle' | 'syncing' | 'synced' | 'permission-denied' | 'error';

export function subscribeAuth(cb: (user: User | null) => void) {
  return onAuthStateChanged(auth, cb);
}

export async function signInWithGoogle(): Promise<User | null> {
  const provider = new GoogleAuthProvider();
  const res = await signInWithPopup(auth, provider);
  return res.user;
}

export async function signOutGoogle(): Promise<void> {
  await signOut(auth);
}

// Local persistence (always active as immediate safety net)
export function saveLocalProject(project: TimetableProject): void {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(project));
  } catch (e) {
    console.warn('localStorage save warning:', e);
  }
}

export function loadLocalProject(): TimetableProject | null {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as TimetableProject;
  } catch {
    return null;
  }
}

export function saveLocalSnapshots(snapshots: SnapshotRecord[]): void {
  try {
    localStorage.setItem(LOCAL_SNAPSHOTS_KEY, JSON.stringify(snapshots.slice(0, 20)));
  } catch {
    // ignore quota issues
  }
}

export function loadLocalSnapshots(): SnapshotRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_SNAPSHOTS_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as SnapshotRecord[];
  } catch {
    return [];
  }
}

export function clearLocalStorageData(clearSnapshots = false): void {
  try {
    localStorage.removeItem(LOCAL_STORAGE_KEY);
    if (clearSnapshots) {
      localStorage.removeItem(LOCAL_SNAPSHOTS_KEY);
    }
  } catch {
    // ignore
  }
}

// Firebase Firestore isolated CRUD (never touches any other collection!)
export async function saveProjectToFirebase(project: TimetableProject): Promise<{ ok: boolean; error?: string }> {
  try {
    const docId = project.meta.id.replace(/[^a-zA-Z0-9_-]/g, '_') || 'default_timetable';
    const ref = doc(db, ISOLATED_COLLECTION, docId);
    // Serialize compactly to stay well under Firestore's 1 MiB document limit
    const payload = {
      meta: project.meta,
      classes: project.classes,
      teachers: project.teachers,
      subjects: project.subjects,
      assignments: project.assignments,
      simultaneousGroups: project.simultaneousGroups,
      coTeachingPairs: project.coTeachingPairs || [],
      specialRooms: project.specialRooms,
      scheduleJson: JSON.stringify(project.schedule),
      cellCount: project.schedule.length,
      updatedAt: new Date().toISOString(),
      version: project.version,
      ownerUid: auth.currentUser?.uid || null,
      appNamespace: 'comcigan-timetable-web-clone',
    };
    await setDoc(ref, payload, { merge: false });
    return { ok: true };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: msg };
  }
}

export async function listProjectsFromFirebase(): Promise<{ projects: CloudProjectSummary[]; error?: string }> {
  try {
    const q = query(
      collection(db, ISOLATED_COLLECTION),
      orderBy('updatedAt', 'desc'),
      limit(25)
    );
    const snap = await getDocs(q);
    const projects: CloudProjectSummary[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        title: data.meta?.title || d.id,
        schoolName: data.meta?.schoolName || '',
        year: data.meta?.year || 2026,
        semester: data.meta?.semester || 2,
        updatedAt: data.updatedAt || '',
        cellCount: data.cellCount || 0,
      };
    });
    return { projects };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { projects: [], error: msg };
  }
}

export async function loadProjectFromFirebase(docId: string): Promise<{ project?: TimetableProject; error?: string }> {
  try {
    const ref = doc(db, ISOLATED_COLLECTION, docId);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      return { error: '해당 시간표 문서를 찾을 수 없습니다.' };
    }
    const data = snap.data();
    const schedule = typeof data.scheduleJson === 'string'
      ? JSON.parse(data.scheduleJson)
      : (data.schedule || []);
    const project: TimetableProject = {
      meta: data.meta,
      classes: data.classes || [],
      teachers: data.teachers || [],
      subjects: data.subjects || [],
      assignments: data.assignments || [],
      simultaneousGroups: data.simultaneousGroups || [],
      coTeachingPairs: data.coTeachingPairs || [],
      specialRooms: data.specialRooms || [],
      schedule,
      updatedAt: data.updatedAt || new Date().toISOString(),
      version: data.version || 1,
    };
    return { project };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { error: msg };
  }
}

export async function saveSnapshotToFirebase(projectId: string, snap: SnapshotRecord): Promise<{ ok: boolean; error?: string }> {
  try {
    const safeProjId = projectId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'default_timetable';
    const ref = doc(db, ISOLATED_COLLECTION, safeProjId, 'snapshots', snap.id);
    await setDoc(ref, {
      id: snap.id,
      name: snap.name,
      createdAt: snap.createdAt,
      assignedCount: snap.assignedCount,
      unassignedCount: snap.unassignedCount,
      conflictCount: snap.conflictCount,
      scheduleJson: JSON.stringify(snap.schedule),
    });
    return { ok: true };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function deleteProjectFromFirebase(docId: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const ref = doc(db, ISOLATED_COLLECTION, docId);
    await deleteDoc(ref);
    return { ok: true };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export const RECOMMENDED_ISOLATED_RULES = `// 기존 앱의 Firestore 규칙은 그대로 유지하고,
// 아래 블록만 service cloud.firestore { match /databases/{database}/documents { ... } } 내부에 추가하세요.
match /${ISOLATED_COLLECTION}/{projectId} {
  allow read, write: if request.auth != null;
  match /snapshots/{snapshotId} {
    allow read, write: if request.auth != null;
  }
}`;
