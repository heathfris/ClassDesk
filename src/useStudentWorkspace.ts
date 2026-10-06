import { useCallback, useEffect, useRef, useState } from "react";
import type { Assignment } from "./Assignments";
import type { CheckInTask } from "./StudentAttendance";

async function read<T>(path: string): Promise<T> {
  const response = await fetch(path, { credentials: "same-origin" });
  const body = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? "读取失败，请稍后重试");
  return body;
}

export function useStudentWorkspace(enabled: boolean) {
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [tasks, setTasks] = useState<CheckInTask[]>([]);
  const [assignmentLoading, setAssignmentLoading] = useState(true);
  const [attendanceLoading, setAttendanceLoading] = useState(true);
  const [assignmentError, setAssignmentError] = useState("");
  const [attendanceError, setAttendanceError] = useState("");
  const lastAssignmentsRead = useRef(0);
  const assignmentsInFlight = useRef<Promise<void> | null>(null);
  const attendanceInFlight = useRef<Promise<void> | null>(null);

  const reloadAssignments = useCallback(() => {
    if (assignmentsInFlight.current) return assignmentsInFlight.current;
    const pending = (async () => {
      setAssignmentError("");
      try {
        const body = await read<{ assignments: Assignment[] }>("/api/assignments");
        setAssignments(body.assignments); lastAssignmentsRead.current = Date.now();
      } catch (reason) { setAssignmentError(reason instanceof Error ? reason.message : "读取任务失败"); }
      finally { setAssignmentLoading(false); assignmentsInFlight.current = null; }
    })();
    assignmentsInFlight.current = pending;
    return pending;
  }, []);

  const reloadAttendance = useCallback(() => {
    if (attendanceInFlight.current) return attendanceInFlight.current;
    const pending = (async () => {
      setAttendanceError("");
      try { const body = await read<{ tasks: CheckInTask[] }>("/api/attendance/check-in"); setTasks(body.tasks); }
      catch (reason) { setAttendanceError(reason instanceof Error ? reason.message : "读取签到任务失败"); }
      finally { setAttendanceLoading(false); attendanceInFlight.current = null; }
    })();
    attendanceInFlight.current = pending;
    return pending;
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void reloadAssignments(); void reloadAttendance();
  }, [enabled, reloadAssignments, reloadAttendance]);

  function refreshForView(view: string) {
    if (view === "studentAttendance") void reloadAttendance();
    if (["practice", "homework", "test"].includes(view) && Date.now() - lastAssignmentsRead.current >= 60_000) void reloadAssignments();
  }
  return {
    assignmentData: { assignments, loading: assignmentLoading, error: assignmentError, reload: reloadAssignments },
    attendanceData: { tasks, loading: attendanceLoading, error: attendanceError, setTasks },
    refreshForView,
  };
}
