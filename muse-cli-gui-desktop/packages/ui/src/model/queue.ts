/**
 * Where a dragged queue row lands. `overId` is the row under the pointer (null past the
 * last row) and `after` says the pointer sits below its midpoint. Returns the destination
 * index, or null when the drop changes nothing — onto its own row, or an unknown id.
 */
export function queueDropIndex(
  ids: readonly string[],
  localId: string,
  overId: string | null,
  after: boolean,
): number | null {
  const from = ids.indexOf(localId);
  if (from < 0) {
    return null;
  }
  if (overId === null) {
    return from === ids.length - 1 ? null : ids.length - 1;
  }
  let anchor = ids.indexOf(overId);
  if (anchor < 0) {
    return null;
  }
  if (after) {
    anchor += 1;
  }
  // The anchor is an insertion point in the un-removed list; lifting the row shifts
  // every point past it down one.
  const target = anchor > from ? anchor - 1 : anchor;
  return target === from ? null : target;
}
