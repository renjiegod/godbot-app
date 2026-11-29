// A chat part's background work as the host lists it in `work.background`: each task's
// kind, title, the command that started it and when it began. The names and the status
// line summary are the desktop's (godbot/shared/background-tasks.js); the chat's status
// line and its sheet (screens/chat/background-tasks.tsx) read the list from here.
import { backgroundTasks } from '../../godbot/shared/background-tasks.js'
import type { BackgroundTask, TeamState } from '../connection.ts'

/** The tasks the host lists for one part, oldest first; none from a host that predates the list. */
export const partTasks = (work: TeamState['work'], sessionId: string | undefined): BackgroundTask[] =>
  backgroundTasks(work, sessionId) as BackgroundTask[]
