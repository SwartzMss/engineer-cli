import { changePreference, readPreferences, type PreferenceChange } from "../../runtime/preferences.js";

export async function listPreferences() {
  return { preferences: await readPreferences() };
}

export function preferenceOperation(change: PreferenceChange) {
  return {
    preview: () => changePreference(change, false),
    commit: () => changePreference(change, true),
  };
}
