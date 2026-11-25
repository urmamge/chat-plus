// Which app this build is. Chat+ is the chat client; Stream Manager is Chat+ plus a Stream screen
// (title, category, tags, viewer counts). Set at build time (`vite --mode stream`), so Chat+'s
// build leaves the Stream Manager code out entirely.
export const STREAM = import.meta.env.VITE_EDITION === "stream";
