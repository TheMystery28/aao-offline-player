/**
 * Wording and choices for the library location notices.
 *
 * @param {{path: string, cases: number, can_move: boolean, resume: boolean, move_files: boolean}} offer
 */
export function offerChoices(offer) {
  const copy = { id: "copy", label: "Copy here" };
  const move = { id: "move", label: "Move here" };
  const dismiss = { id: "dismiss", label: "Don't ask again" };
  if (offer.resume) {
    const finish = offer.move_files ? move : copy;
    return [{ id: finish.id, label: "Finish importing" }, dismiss];
  }
  return offer.can_move ? [copy, move, dismiss] : [copy, dismiss];
}

export function describeOffer(offer) {
  if (offer.resume) {
    return "An import from " + offer.path + " did not finish.";
  }
  const what = offer.cases === 0 ? "A library" : offer.cases + (offer.cases === 1 ? " case" : " cases");
  return "Found " + what + " in " + offer.path + ". Moving is faster and leaves that folder empty.";
}

export function fallbackNotice(status) {
  if (!status.profile_fallback) return null;
  return "The app's folder is read-only, so your library is kept in " + status.data_dir + ".";
}
