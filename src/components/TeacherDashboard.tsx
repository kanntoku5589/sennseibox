import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  ClipboardCheck,
  FileSpreadsheet,
  LogOut,
  Menu,
  Users,
  X,
} from 'lucide-react';
import { apiFetch } from '../api.ts';
import type { Assignment, AuthUser, StudentRecord } from '../types.ts';
import { AssignmentsTab } from './teacher/AssignmentsTab.tsx';
import { GradesTab } from './teacher/GradesTab.tsx';
import { StudentsTab } from './teacher/StudentsTab.tsx';
import { SubmissionsReviewTab } from './teacher/SubmissionsReviewTab.tsx';

interface TeacherDashboardProps {
  user: AuthUser;
  onLogout: () => void;
}

type TeacherNav = 'submissions' | 'assignments' | 'grades' | 'students';

export const TeacherDashboard: React.FC<TeacherDashboardProps> = ({ user, onLogout }) => {
  const [activeNav, setActiveNav] = useState<TeacherNav>('submissions');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [assignments, setAssignments] = useState<
    Array<Assignment & { targetCount?: number; submittedCount?: number; ungradableCount?: number }>
  >([]);
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [classes, setClasses] = useState<Array<{ grade: number; className: string }>>([]);
  const [loading, setLoading] = useState(true);

  const loadAll = useCallback(async () => {
    try {
      const [aRes, sRes, cRes] = await Promise.all([
        apiFetch<{
          assignments: Array<
            Assignment & { targetCount?: number; submittedCount?: number; ungradableCount?: number }
          >;
        }>('/api/teacher/assignments'),
        apiFetch<{ students: StudentRecord[] }>('/api/teacher/students'),
        apiFetch<{ classes: Array<{ grade: number; className: string }> }>('/api/teacher/classes'),
      ]);
      setAssignments(aRes.assignments);
      setStudents(sRes.students);
      setClasses(cRes.classes);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const totalUngradable = assignments.reduce((acc, a) => acc + (a.ungradableCount ?? 0), 0);

  const navItems: Array<{ key: TeacherNav; label: string; icon: React.ReactNode; count?: number }> = [
    {
      key: 'submissions',
      label: '提出状況・AI採点確認',
      icon: <ClipboardCheck className="w-4 h-4" />,
      count: totalUngradable > 0 ? totalUngradable : undefined,
    },
    {
      key: 'assignments',
      label: '課題登録・資料管理',
      icon: <FileSpreadsheet className="w-4 h-4" />,
    },
    {
      key: 'grades',
      label: '成績集計・ABC評価',
      icon: <BarChart3 className="w-4 h-4" />,
    },
    {
      key: 'students',
      label: '生徒管理・Excel出力',
      icon: <Users className="w-4 h-4" />,
    },
  ];

  const activeTitle = navItems.find((n) => n.key === activeNav)?.label ?? '';

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex">
      {/* Desktop Left Sidebar (256px) */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-slate-200">
        <div className="h-16 px-5 border-b border-slate-200 flex items-center gap-2.5">
          <BookOpen className="w-5 h-5 text-[#1E3A5F]" />
          <span className="text-base font-bold text-slate-900 whitespace-nowrap">まなびワークス</span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const active = activeNav === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveNav(item.key)}
                className={`w-full px-3.5 py-2.5 rounded-xl text-sm font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#1E3A5F] text-white font-semibold'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </span>
                {item.count !== undefined && (
                  <span
                    className={`text-xs font-mono-num font-bold ${
                      active ? 'text-amber-200' : 'text-amber-700'
                    }`}
                  >
                    要確認 {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-3">
          <div className="text-xs">
            <p className="font-semibold text-slate-900">{user.name}</p>
            <p className="text-slate-500 font-mono-num">教員ID: {user.teacherId}</p>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="w-full h-9 px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>ログアウト</span>
          </button>
        </div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {sidebarOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div className="fixed inset-0 bg-slate-900/50" onClick={() => setSidebarOpen(false)} />
          <div className="relative w-64 bg-white h-full flex flex-col border-r border-slate-200 z-10">
            <div className="h-14 px-4 border-b border-slate-200 flex items-center justify-between">
              <span className="text-base font-bold text-slate-900">まなびワークス</span>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {navItems.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setActiveNav(item.key);
                    setSidebarOpen(false);
                  }}
                  className={`w-full px-3.5 py-2.5 rounded-xl text-sm font-medium flex items-center gap-2.5 cursor-pointer ${
                    activeNav === item.key
                      ? 'bg-[#1E3A5F] text-white font-semibold'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
            </nav>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-slate-200 text-slate-700 cursor-pointer"
              aria-label="メニューを開く"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-slate-400 hidden sm:inline">教員管理</span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <h1 className="font-bold text-slate-900 truncate">{activeTitle}</h1>
            </div>
          </div>

          <div className="flex items-center gap-4 text-xs text-slate-600 shrink-0">
            <span className="hidden md:inline font-mono-num">
              登録クラス: {classes.length} · 生徒数: {students.length}名
            </span>
            <button
              type="button"
              onClick={onLogout}
              className="lg:hidden px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700"
            >
              ログアウト
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-8 max-w-[1400px] w-full mx-auto">
          {loading ? (
            <div className="py-16 text-center text-sm text-slate-500">データを読み込んでいます...</div>
          ) : activeNav === 'submissions' ? (
            <SubmissionsReviewTab
              assignments={assignments}
              classes={classes}
              onRefreshParent={loadAll}
            />
          ) : activeNav === 'assignments' ? (
            <AssignmentsTab
              assignments={assignments}
              students={students}
              classes={classes}
              onRefresh={loadAll}
            />
          ) : activeNav === 'grades' ? (
            <GradesTab assignments={assignments} />
          ) : (
            <StudentsTab
              students={students}
              classes={classes}
              assignments={assignments}
              onRefresh={loadAll}
            />
          )}
        </main>
      </div>
    </div>
  );
};
