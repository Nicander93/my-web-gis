interface WorkspaceDraft {
  nextStep: string
  isPending(): boolean
  kind?: 'property'
}

const drafts = new Map<symbol, WorkspaceDraft>()

/** 登记尚未应用到项目的交互草稿，并保留完成或取消的操作提示。 */
export function registerWorkspaceDraft(nextStep: string, isPending = () => true, kind?: WorkspaceDraft['kind']): () => void {
  const key = Symbol()
  drafts.set(key, { nextStep, isPending, kind })
  return () => { drafts.delete(key) }
}

function findPendingDraft(kind?: WorkspaceDraft['kind']): WorkspaceDraft | undefined {
  for (const draft of drafts.values()) if ((!kind || draft.kind === kind) && draft.isPending()) return draft
}

export function hasWorkspaceDrafts(): boolean { return findPendingDraft() !== undefined }

export function assertNoWorkspaceDrafts(kind?: WorkspaceDraft['kind']): void {
  const draft = findPendingDraft(kind)
  if (draft) throw new Error(draft.nextStep)
}
