/** Huli: What a zip holds, folders left out. */
export interface ArchiveListing {
  /** Its first files, in its own order. */
  files: { path: string; size: number }[]
  /** How many it holds in all, and their size once unpacked. */
  count: number
  unpacked: number
}

/** A file that is not shown as text; an archive with what it holds. */
export type MayBeArchive = { archive?: ArchiveListing }
