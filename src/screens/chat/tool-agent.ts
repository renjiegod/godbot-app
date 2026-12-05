const actions: Record<string, string> = {
  spawnAgent: 'Start agent',
  sendInput: 'Send input to agent',
  sendMessage: 'Send message to agent',
  followupTask: 'Give agent a follow-up task',
  wait: 'Wait for agents',
  interruptAgent: 'Interrupt agent',
  closeAgent: 'Close agent',
  resumeAgent: 'Resume agent',
  listAgents: 'List agents',
  started: 'Agent started',
  interacted: 'Agent interaction',
  interrupted: 'Agent interrupted',
  completed: 'Agent completed',
}

export function agentAction(action?: string): string {
  return action && Object.hasOwn(actions, action) ? actions[action] : 'Call agent'
}

const statuses: Record<string, string> = {
  pendingInit: 'Starting',
  running: 'Running',
  completed: 'Done',
  failed: 'Failed',
  errored: 'Failed',
  interrupted: 'Interrupted',
  shutdown: 'Closed',
  notFound: 'Agent unavailable',
}

export function agentStatus(status?: string): string {
  return status && Object.hasOwn(statuses, status) ? statuses[status] : status ?? ''
}
