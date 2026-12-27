// Routes live session patch batches to watchers by negotiated device capabilities.

import type { HostEvent } from '@shared/agent-host'
import type { PortDevice } from '@shared/remote/device'
import type { PatchBatch } from '@shared/thread'

export interface PatchFanoutHub {
  deviceOf(portId: string): PortDevice | null
  send(portIds: readonly string[], event: HostEvent, hashed?: () => HostEvent): void
}

/**
 * Splits `portIds` across negotiated `tool-output-append` and `patch-image-refs` capabilities so
 * local windows (`device === null`) and up-to-date peers get incremental patches / stored blob refs
 * while older peers keep receiving full inline updates and bytes.
 */
export function sendSessionPatches(
  hub: PatchFanoutHub,
  epoch: string,
  counted: PatchBatch,
  portIds: readonly string[],
  legacy?: () => PatchBatch,
  withImageRefs?: (batch: PatchBatch) => PatchBatch,
  /** Huli: the batch for a device that reads stored images by hash but takes no refs in patches. */
  byHash?: (batch: PatchBatch) => PatchBatch,
): void {
  const sendInline = (ids: readonly string[], sent: PatchBatch): void =>
    hub.send(
      ids,
      { type: 'session.patches', batch: sent },
      byHash ? () => ({ type: 'session.patches', batch: byHash(sent) }) : undefined,
    )
  const batch = { ...counted, epoch }
  if (!legacy && !withImageRefs) {
    sendInline(portIds, batch)
    return
  }
  const modernRefs: string[] = []
  const modernInline: string[] = []
  const olderRefs: string[] = []
  const olderInline: string[] = []
  for (const portId of portIds) {
    const device = hub.deviceOf(portId)
    const wantsAppend = !device || device.toolOutputAppend === true
    const wantsImageRefs =
      withImageRefs !== undefined &&
      (!device || (device.imageRefs === true && device.patchImageRefs === true))
    if (wantsAppend) {
      if (wantsImageRefs) modernRefs.push(portId)
      else modernInline.push(portId)
    } else {
      if (wantsImageRefs) olderRefs.push(portId)
      else olderInline.push(portId)
    }
  }
  if (modernRefs.length > 0) {
    hub.send(modernRefs, {
      type: 'session.patches',
      batch: withImageRefs ? withImageRefs(batch) : batch,
    })
  }
  if (modernInline.length > 0) {
    sendInline(modernInline, batch)
  }
  if (olderRefs.length > 0 || olderInline.length > 0) {
    const downgraded = legacy ? { ...legacy(), epoch } : batch
    if (olderRefs.length > 0) {
      hub.send(olderRefs, {
        type: 'session.patches',
        batch: withImageRefs ? withImageRefs(downgraded) : downgraded,
      })
    }
    if (olderInline.length > 0) {
      sendInline(olderInline, downgraded)
    }
  }
}
