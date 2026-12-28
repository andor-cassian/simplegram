// Тексты входа и шапки, общие для страниц входа, чата и админки (UI-05).

export const accountEn = {
  pleaseLogin: 'Please login',
  signIn: 'Sign in with Google',
  signingIn: 'Signing in…',
  // Причина из адреса /?login=… (FR-178, AC-197…AC-200).
  loginErrors: {
    cancelled: 'Sign-in was cancelled. You can try again.',
    failed: "Google sign-in didn't work. Please try again.",
    unavailable: 'Sign-in is unavailable right now. Try again in a minute.',
  },
  signOut: 'Sign out',
  signOutFailed: "Couldn't sign out. Try again.",
  adminMenu: 'Admin menu',
  settings: 'Settings',
  userChats: 'User chats',
  statistics: 'Statistics',
  manageDocuments: 'Manage documents',
  privacyTitle: 'Your data',
};
