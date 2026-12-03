/** Words on the server-mode screens (server migration step 1). Short, no filler lines. */
export const serverCopy = {
  loading: "Opening Platypus…",
  signIn: {
    title: "Sign in to Platypus",
    email: "Email",
    send: "Email me a sign-in link",
    sending: "Sending…",
    sent: "Check your email for a sign-in link. On another device? Type the 6-digit code from the same email.",
    code: "6-digit code",
    verify: "Sign in",
    other: "Use another email",
    badEmail: "Enter a valid email address.",
  },
  join: {
    title: "Join {club}",
    who: "Which officer are you?",
    join: "Join",
    none: "Every officer seat in this club is taken. Ask your president for help.",
    invalid: "This invite link is not valid. Ask your president for a new one.",
    open: "Open my club",
  },
  account: { signOut: "Sign out", label: "Signed in as {email}" },
  sync: {
    retrying: "Not saved yet. Reconnecting…",
    refused: "A change was not saved: the server did not allow it.",
    signin: "Your sign-in has ended.",
    signInAgain: "Sign in again",
    removed: "You are no longer a member of this club.",
    dismiss: "Dismiss",
  },
  failed: "Platypus could not reach the server. Check the connection, then try again.",
  retry: "Try again",
  notConfigured: "Platypus is not connected to its server yet.",
}

export const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "")
