// Native cancel, programmatic close and the browser's queued close event
// share one cleanup. A delayed event must not close a newly reopened dialog.
export function bindDialog(dialog: HTMLDialogElement, cleanup: () => void) {
  let active = false
  const finish = () => {
    if (!active || dialog.open) return
    active = false
    cleanup()
  }
  const close = () => {
    if (dialog.open) dialog.close()
    finish()
  }
  dialog.addEventListener('cancel', event => { event.preventDefault(); close() })
  dialog.addEventListener('close', finish)
  return { opened() { active = true }, close }
}
