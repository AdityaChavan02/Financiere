/**
 * A note, kept in this browser, that someone was signed in the last time the app was open. The early loader uses it to
 * start the signed-in screens' data at once for a returning person, and to ask for nothing when nobody is signed in
 * (first visit, after signing out), so the browser console is not filled with refused requests. It is only a hint: the
 * server still decides, and a wrong hint costs one refused request.
 */
const KEY = "financiere.signed-in";

export const hasSessionHint = (): boolean => {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
};

export function setSessionHint(on: boolean): void {
  try {
    if (on) localStorage.setItem(KEY, "1");
    else localStorage.removeItem(KEY);
  } catch {
    /* the hint is lost; the app still works */
  }
}
