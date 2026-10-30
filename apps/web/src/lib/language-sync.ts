/**
 * Keeping the screen language in step between this device and the person's profile.
 *
 * The rule is that a choice made on this device is never overwritten by a guess:
 *  - the first time the profile is read, a device with no choice of its own takes the language saved on the profile
 *    (a new device picks up where the person left off); a device that already has a choice saves it to the profile;
 *  - after that, any change on this device is saved.
 */
export type LanguageSyncAction = { apply: string } | { save: string } | null;

export function languageSync(o: {
  /** The language saved on the profile, if any. */
  saved: string | null;
  /** The language this device is showing now. */
  device: string;
  /** Whether the person has picked a language on this device. */
  chosenHere: boolean;
  /** True for the first look after the profile was read. */
  first: boolean;
}): LanguageSyncAction {
  if (o.saved === o.device) return null;
  if (o.first) {
    if (o.saved && !o.chosenHere) return { apply: o.saved };
    return o.chosenHere ? { save: o.device } : null;
  }
  // a device with no choice of its own never saves (it may still be loading a language it was just given)
  return o.chosenHere ? { save: o.device } : null;
}
