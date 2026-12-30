import { MAP_VERSION_V3 } from './v30Contracts'

// Race times are comparable only within the same course layout.
export const COURSE_VERSION = 30
export type SaveSlotKind = 'current' | 'supported-legacy' | 'future_or_unknown'
export type CourseVersionKind = 'current' | 'supported-legacy' | 'future_or_unknown'

export function classifyCourseVersion(data: unknown): CourseVersionKind {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return 'future_or_unknown'
  const version = 'courseVersion' in data ? data.courseVersion : undefined
  if (version === COURSE_VERSION) return 'current'
  if (version === undefined || version === null ||
      (typeof version === 'number' && Number.isInteger(version) && version >= 1 && version < COURSE_VERSION))
    return 'supported-legacy'
  return 'future_or_unknown'
}

export function classifySaveSlot(data: unknown): SaveSlotKind {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return 'future_or_unknown'
  const version = 'mapVersion' in data ? data.mapVersion : undefined
  if (version === MAP_VERSION_V3) return 'current'
  if (version === undefined || version === null ||
      (typeof version === 'number' && Number.isInteger(version) && version >= 1 && version < MAP_VERSION_V3))
    return 'supported-legacy'
  return 'future_or_unknown'
}
